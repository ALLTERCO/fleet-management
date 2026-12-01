import * as fs from 'node:fs';
import * as path from 'node:path';

import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {paramStr} from '@platform/web/utils/webParams.util';
import {downloadByName} from '@platform/web/utils/webSendFileByName.util';
import {
    auditLogsPath,
    emReportsPath
} from '@platform/web/utils/webUploadPaths.util';
import express from 'express';

import {
    createAuditDownloadUrl,
    getAuditExportOwner,
    hasValidAuditDownloadTicket
} from '../../application/services/auditExportTicket.service';
import {isExportOwner} from '../../application/services/ports/exportOwnership.slot';

@Injectable()
export class AuditDownloadController {
    public readonly router: express.Router;

    public constructor(private readonly guards: IdentityAccessWebGuards) {
        const router = express.Router();
        this.mountAuditLogRoutes(router);
        this.mountReportRoutes(router);
        this.router = router;
    }

    private mountAuditLogRoutes(router: express.Router): void {
        router.get(
            '/audit-log/download/:filename',
            httpRouteLimit({
                name: 'audit-log-download',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            }),
            (req, res) => this.serveAuditLog(req, res)
        );

        router.post(
            '/audit-log/download-ticket/:filename',
            this.guards.requiresAuditView,
            httpRouteLimit({
                name: 'audit-log-download-ticket',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            }),
            (req, res) => this.mintAuditLogTicket(req, res)
        );
    }

    private mountReportRoutes(router: express.Router): void {
        // Same uploads/reports directory as /exports/download. Owner-bound via
        // Redis (or in-memory in single-process deploys); ReportComponent CSV
        // writers and handleEnergyExport both call bindExportOwner so every
        // file written under uploads/reports has an owner. Without this check
        // the legacy admin-only route would let any admin download an export
        // CSV created by another user — including across tenants — bypassing
        // the owner bind enforced on /exports/download.
        router.get(
            '/reports/download/:filename',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'reports-download',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            }),
            (req, res) => this.serveOwnerBoundReportArtifact(req, res)
        );

        // One-off export downloads — owner-bound via Redis (or in-memory in
        // single-process deploys). No token in URL.
        router.get(
            '/exports/download/:filename',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'exports-download',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            }),
            (req, res) => this.serveOwnerBoundReportArtifact(req, res)
        );
    }

    // The audit CSV itself: a valid ticket or the original exporter may read it.
    private async serveAuditLog(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const filename = paramStr(req.params.filename);
        if (!/^audit-log-([0-9]+|fleet)-\d+\.csv$/.test(filename)) {
            res.status(400).send('Invalid filename');
            return;
        }

        // Cross-tenant guard: tickets are user-bound and the role-bypass
        // path additionally requires the caller to be the original exporter.
        // A foreign-tenant admin/auditor who guesses a filename gets a 403.
        const userId = req.user?.userId;
        const owner = await getAuditExportOwner(filename);
        const hasValidTicket = await hasValidAuditDownloadTicket(
            filename,
            typeof req.query.ticket === 'string' ? req.query.ticket : undefined,
            userId
        );
        const isOriginalExporter = Boolean(
            userId &&
                owner === userId &&
                req.user &&
                req.user.username !==
                    identityAccess.unauthorizedUser().username &&
                this.guards.userCanViewAuditLog(req.user)
        );

        if (!hasValidTicket && !isOriginalExporter) {
            res.status(403).end();
            return;
        }

        // OWASP CWE-22 belt-and-braces: even though the regex above already
        // blocks `../`, basename() strips any directory traversal that
        // could slip past a future regex tweak.
        const safeName = path.basename(filename);
        const fullPath = path.join(auditLogsPath, safeName);
        fs.access(fullPath, fs.constants.R_OK, (err) => {
            if (err) {
                res.status(404).send('File not found');
                return;
            }
            downloadByName(res, auditLogsPath, safeName);
        });
    }

    // Mints a short-lived download ticket for the caller's own export.
    private async mintAuditLogTicket(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const filename = paramStr(req.params.filename);
        if (!/^audit-log-([0-9]+|fleet)-\d+\.csv$/.test(filename)) {
            res.status(400).json({error: 'Invalid filename'});
            return;
        }
        // Mint-ticket also requires owner match — prevents a tenant-A
        // auditor from minting a ticket against a tenant-B file.
        const userId = req.user?.userId;
        const owner = await getAuditExportOwner(filename);
        if (!userId || owner !== userId) {
            res.status(403).json({error: 'forbidden'});
            return;
        }
        const fullPath = path.join(auditLogsPath, filename);
        fs.access(fullPath, fs.constants.R_OK, async (err) => {
            if (err) {
                res.status(404).json({error: 'File not found'});
                return;
            }
            const downloadUrl = await createAuditDownloadUrl(filename, userId);
            res.json({downloadUrl});
        });
    }

    // Owner-bound artifact download from uploads/reports. Shared by reports +
    // exports routes — same regex, owner check, path, and access guard.
    private async serveOwnerBoundReportArtifact(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const filename = paramStr(req.params.filename);
        // CSV, HTML and XLSX companions are all owner-bound report artifacts.
        if (!/^[a-zA-Z0-9\-_.]+\.(csv(\.gz)?|html|xlsx|pdf)$/.test(filename)) {
            res.status(400).send('Invalid filename');
            return;
        }
        const userId = req.user?.userId;
        if (
            !userId ||
            !(await isExportOwner(filename, userId, req.user?.organizationId))
        ) {
            res.status(403).end();
            return;
        }
        // CWE-22 belt-and-braces: the regex already blocks separators; basename
        // strips any traversal a future regex tweak might let through.
        const safeName = path.basename(filename);
        const fullPath = path.join(emReportsPath, safeName);
        fs.access(fullPath, fs.constants.R_OK, (err) => {
            if (err) {
                res.status(404).send('File not found');
                return;
            }
            void identityAccess.writeReportDownloaded({
                tenantId:
                    typeof req.user?.organizationId === 'string'
                        ? req.user.organizationId
                        : null,
                actorId: identityAccess.authzAuditActor(req.user),
                file: safeName,
                route: req.path.startsWith('/reports/')
                    ? '/reports/download'
                    : '/exports/download'
            });
            if (safeName.endsWith('.xlsx')) {
                res.type(
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                );
            }
            if (safeName.endsWith('.pdf')) res.type('application/pdf');
            downloadByName(res, emReportsPath, safeName);
        });
    }
}
