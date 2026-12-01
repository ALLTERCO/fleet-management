import {pipeline} from 'node:stream/promises';

import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {paramStr} from '@platform/web/utils/webParams.util';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';
import express from 'express';

import {openOrganizationExport} from '../../organizationExportJobs';

/** The organization export download router that WebRoutes mounts. */
interface OrganizationExportRoutesContract {
    readonly router: express.Router;
}

/** The organization export download route; tests build a router with their own dependencies. */
@Injectable()
export class OrganizationExportRoutes
    implements OrganizationExportRoutesContract
{
    public readonly router: express.Router;

    public constructor(private readonly guards: IdentityAccessWebGuards) {
        this.router = this.createRouter();
    }

    public createRouter(
        dependencies = {openOrganizationExport, senderFromUser}
    ): express.Router {
        const router = express.Router();
        router.get(
            '/organization/exports/:id',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'organization-export-download',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            }),
            (req, res, next) => this.streamExport(req, res, next, dependencies)
        );
        return router;
    }

    // Streams the zip, rechecking access on every chunk so a revoked sender stops mid-download.
    private async streamExport(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
        dependencies: {
            openOrganizationExport: typeof openOrganizationExport;
            senderFromUser: typeof senderFromUser;
        }
    ): Promise<void> {
        try {
            const sender = await dependencies.senderFromUser(req.user!);
            const id = paramStr(req.params.id);
            const artifact = await dependencies.openOrganizationExport(
                id,
                sender
            );
            const stream = artifact.handle.createReadStream();
            const abort = () => stream.destroy();
            res.once('close', abort);
            res.set({
                'Content-Type': 'application/zip',
                'Content-Length': String(artifact.bytes),
                'Content-Disposition': `attachment; filename="fleet-export-${id}.zip"`,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff'
            });
            try {
                await pipeline(
                    stream,
                    async function* (source) {
                        for await (const chunk of source) {
                            await artifact.checkAccess();
                            yield chunk;
                        }
                    },
                    res
                );
            } finally {
                res.off('close', abort);
                stream.destroy();
            }
        } catch (error) {
            if (res.headersSent) res.destroy();
            else next(error);
        }
    }
}
