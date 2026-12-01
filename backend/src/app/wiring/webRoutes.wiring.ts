// The app's ordered web route list: auth first, then every module's routes.
// platform/web calls mountWebAuth after the cookie parser and WebRoutes.mount
// after its own static routes. Order is behavior: keep it.
import * as path from 'node:path';

import {Injectable} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';

import {mcpAudienceGate} from '../../modules/ai-assistant/application/services/web/mcpAudienceGate';
import {McpRoutes} from '../../modules/ai-assistant/application/services/web/routes/mcp';
import {mcpResourceMetadata} from '../../modules/ai-assistant/application/services/web/routes/mcpResourceMetadata';
import {OauthEmail} from '../../modules/alerts-notifications/application/services/web/routes/oauthEmail';
import {AuditDownloadController} from '../../modules/audit/api/controllers/auditDownload.controller';
import {AutomationHooksRoutes} from '../../modules/automation/application/services/web/routes/automationHooks';
import {
    NodeRedProxyRoutes,
    nodeRedSessionPreflight
} from '../../modules/automation/application/services/web/routes/nodeRedProxy';
import {buildCoverage} from '../../modules/devices/application/services/componentCoverage';
import {getAll as getAllDevices} from '../../modules/devices/application/services/DeviceCollector';
import {
    getUserFromToken,
    UNAUTHORIZED_USER
} from '../../modules/identity-access/application/services/user';
import {
    authFailureFor,
    isLoggedIn,
    isNotDefaultUser,
    requireGrafanaPermission,
    requiresServerHealth
} from '../../modules/identity-access/application/services/web/authMiddleware';
import {selectHttpAuthToken} from '../../modules/identity-access/application/services/web/authToken';
import {httpTenantLogScope} from '../../modules/identity-access/application/services/web/httpTenantLogScope';
import authSession from '../../modules/identity-access/application/services/web/routes/authSession';
import {ZitadelActionsRoutes} from '../../modules/identity-access/application/services/web/routes/zitadelActions';
import {identityAccess} from '../../modules/identity-access/public/facade/identityAccess.facade';
import {
    ApiDocsRoutes,
    llmsTxtRouter
} from '../../modules/integrations/application/services/web/routes/apiDocs';
import {DeviceProxyRoutes} from '../../modules/integrations/application/services/web/routes/device-proxy';
import {ProviderReceiptsRoutes} from '../../modules/integrations/application/services/web/routes/providerReceipts';
import {TariffLivePushRoutes} from '../../modules/integrations/application/services/web/routes/tariffLivePush';
import {BackupImport} from '../../modules/organization-lifecycle/application/services/web/routes/backupImport';
import {OrganizationDeletionStatus} from '../../modules/organization-lifecycle/application/services/web/routes/organizationDeletionStatus';
import {OrganizationExportRoutes} from '../../modules/organization-lifecycle/application/services/web/routes/organizationExport';
import {AssetUploadRoutes} from '../../modules/places-dashboards/application/services/web/routes/assetUploadRoutes';
import {EmailAssetsRoutes} from '../../modules/places-dashboards/application/services/web/routes/emailAssetsRoutes';
import {FloorPlanUploadRoutes} from '../../modules/places-dashboards/application/services/web/routes/floorPlanUploadRoutes';
import {GrafanaAlertWebhookRoutes} from '../../modules/places-dashboards/application/services/web/routes/grafanaAlertWebhookRoutes';
import {GrafanaRoutes} from '../../modules/places-dashboards/application/services/web/routes/grafanaRoutes';
import {MediaRoutes} from '../../modules/places-dashboards/application/services/web/routes/mediaRoutes';
import {UploadAssetRoutes} from '../../modules/places-dashboards/application/services/web/routes/uploadAssetsRoutes';
import {configRc, tuning} from '../../platform/config';
import {getLogger} from '../../platform/shared/services/logging/logger';
import {
    extractFloorPlanAccess,
    floorPlanStatic,
    httpTokenAndUserMiddleware
} from '../../platform/web';
import {senderFromUser} from '../../platform/web/utils/webSenderFromRequest.util';
import {LegacyExpressAdapter} from '../boot/legacyExpressAdapter';

import type express from 'express';
import type {UploadAccess, UserLookup} from '../../platform/web';

// The HTTP inventory generator reads a mount prefix only from a const in the same file.
const AUTOMATION_HOOKS_PATH = '/automation-hooks';

const userLookup: UserLookup = {
    selectToken: selectHttpAuthToken,
    userFromToken: getUserFromToken,
    anonymous: UNAUTHORIZED_USER,
    authFailureFor
};

type UploadAccessExtractor = (req: express.Request) => UploadAccess;

// Generic gate: 404 on malformed path, 403 on org mismatch or denied
// component:read, otherwise next(). Replaces the inline async-IIFE
// pattern that used to live once per upload tree.
function uploadAccessGate(
    extractor: UploadAccessExtractor
): express.RequestHandler {
    return (req, res, next) => {
        const access = extractor(req);
        if (access.notFoundReason) {
            res.status(404).json({error: access.notFoundReason});
            return;
        }
        if (access.orgId && req.user?.organizationId !== access.orgId) {
            res.status(403).json({error: 'permission denied'});
            return;
        }
        void (async () => {
            const sender = await senderFromUser(req.user!, {sourceIp: req.ip});
            const decision =
                await identityAccess.canPerformComponentOperationAsync(
                    sender,
                    access.component,
                    'read',
                    access.resourceId
                );
            if (!identityAccess.isComponentPermissionAllowed(decision)) {
                res.status(403).json({error: 'permission denied'});
                return;
            }
            next();
        })().catch(next);
    };
}

function safeBuildCoverageResponse(res: express.Response): void {
    try {
        res.json(buildCoverage(getAllDevices()));
    } catch (err) {
        getLogger('web').error('coverage_route_failed', {err});
        res.status(500).json({
            error: {code: -32000, message: 'Internal error'}
        });
    }
}

/** The app's route list; the app boot gets it from the Nest app and hands its mount to the web start. */
@Injectable()
export class WebRoutes {
    public constructor(
        private readonly grafanaAlertWebhook: GrafanaAlertWebhookRoutes,
        private readonly assetUpload: AssetUploadRoutes,
        private readonly emailAssets: EmailAssetsRoutes,
        private readonly floorPlanUpload: FloorPlanUploadRoutes,
        private readonly media: MediaRoutes,
        private readonly httpAdapterHost: HttpAdapterHost,
        private readonly backupImport: BackupImport,
        private readonly auditDownload: AuditDownloadController,
        private readonly deletionStatus: OrganizationDeletionStatus,
        private readonly organizationExport: OrganizationExportRoutes,
        private readonly uploadAssets: UploadAssetRoutes,
        private readonly grafana: GrafanaRoutes,
        private readonly providerReceipts: ProviderReceiptsRoutes,
        private readonly tariffLivePush: TariffLivePushRoutes,
        private readonly apiDocs: ApiDocsRoutes,
        private readonly deviceProxy: DeviceProxyRoutes,
        private readonly zitadelActions: ZitadelActionsRoutes,
        private readonly oauthEmail: OauthEmail,
        private readonly mcp: McpRoutes,
        private readonly automationHooks: AutomationHooksRoutes,
        private readonly nodeRedProxy: NodeRedProxyRoutes
    ) {}

    /** Auth and token middleware, mounted after the cookie parser and before every route. */
    public mountAuth(app: express.Express): void {
        app.use(
            '/api/organization/deletion',
            httpTenantLogScope(),
            this.deletionStatus.router
        );
        app.use(httpTokenAndUserMiddleware(userLookup, getLogger('web')));
        app.use(httpTenantLogScope());
        app.use(mcpAudienceGate());
    }

    private mountControllers(app: express.Express): void {
        const adapter = this.httpAdapterHost.httpAdapter;
        if (adapter instanceof LegacyExpressAdapter)
            app.use(adapter.controllerRoutes);
    }

    /** Every module's routes, in today's order, after the platform's static routes. */
    public mount(app: express.Express): void {
        this.uploadAssets.registerUploadAssetRoutes(app);
        // Auth-gated upload trees. Asset library binaries are served only
        // through /api/assets/:id (org check + asset row lookup).

        // Floor-plan images. Path: /<locationId>/<sha>.<ext> — no org segment
        // because location:read implies tenant binding.
        app.use(
            '/uploads/floor-plans',
            isLoggedIn,
            uploadAccessGate(extractFloorPlanAccess),
            floorPlanStatic(
                path.join(__dirname, '../../../uploads/floor-plans')
            )
        );

        // The Nest controllers' routes: today the firmware file download (unauthenticated on
        // purpose, rate-limited in its module) and the firmware upload. They sit here, where the
        // download always was, so they see the request the web chain above has prepared. The
        // upload used to mount after the media router; no layer between matches its path.
        this.mountControllers(app);

        // OAuth discovery for /mcp is public by definition (RFC 9728).
        app.use(mcpResourceMetadata);
        // /api/switch (deprecated GET-based device toggle) removed —
        // callers must use /rpc/switch.Toggle. The legacy endpoint was
        // CSRF-able via cookie auth and only kept under a Sunset header.
        app.use('/api', this.tariffLivePush.router);
        app.use('/api/notifications', this.providerReceipts.router);
        // Grafana alert webhook is shared-secret authed — must mount BEFORE the
        // `/api` isLoggedIn gate below, or it 403s before checking its secret.
        if (configRc.graphs?.grafana) {
            app.use(
                '/api/grafana',
                this.grafanaAlertWebhook.buildDefaultRouter()
            );
        }
        // OAuth callback is intentionally unauthenticated — the state token in the
        // query string is the CSRF + identity proof.
        app.use('/api/oauth', this.oauthEmail.router);
        // Zitadel Action callbacks are signed webhooks. They must run before the
        // broad `/api` auth gate so external deletes/revocations can reach FM.
        app.use('/api/zitadel/actions', this.zitadelActions.router);
        // Session teardown is unauthenticated by design — only a server Set-Cookie
        // can clear an httpOnly cookie for an already-expired session — and the API
        // docs redirect an unauthenticated browser to login. Both must mount BEFORE
        // the broad `/api` isLoggedIn gate below, which would otherwise 401 them.
        app.use('/api/auth/session', authSession);
        app.use('/api/docs', this.apiDocs.router);
        app.use('/api/notifications', isLoggedIn, this.emailAssets.router);
        app.use('/api/uploads', isLoggedIn, this.floorPlanUpload.router);
        app.use('/api', isLoggedIn, this.organizationExport.router);
        app.use('/api', isLoggedIn, this.assetUpload.router);
        if (configRc.graphs?.grafana) {
            app.use(
                '/grafana',
                isLoggedIn,
                requireGrafanaPermission,
                this.grafana.router
            );
        }
        // Node-RED routes only mount when the feature is enabled; absent the
        // flag, /node-red/* falls through to the catch-all 404.
        if (tuning.nodeRed.enabled) {
            // Bound under the old names: the HTTP inventory and auth matrix read them from source.
            const nodeRed = this.nodeRedProxy;
            const renewNodeRedSession =
                nodeRed.renewNodeRedSession.bind(nodeRed);
            const closeNodeRedSession =
                nodeRed.closeNodeRedSession.bind(nodeRed);
            const authenticateNodeRedRequest =
                nodeRed.authenticateNodeRedRequest.bind(nodeRed);
            const requireNodeRedPermission =
                nodeRed.requireNodeRedPermission.bind(nodeRed);
            app.options('/node-red/session', nodeRedSessionPreflight);
            // Checks the sign-in itself: a refused keepalive ends the user's sessions.
            app.post('/node-red/session', renewNodeRedSession);
            // Logout must work after the session or the right is gone.
            app.delete('/node-red/session', closeNodeRedSession);
            app.use(
                '/node-red',
                authenticateNodeRedRequest,
                isNotDefaultUser,
                requireNodeRedPermission,
                this.nodeRedProxy.router
            );
            // Public on purpose: the Node-RED node checks each hook's secret.
            app.use(AUTOMATION_HOOKS_PATH, this.automationHooks.buildRouter());
        }
        app.use('/api/device-proxy', this.deviceProxy.router);
        app.use('/llms.txt', llmsTxtRouter);
        app.use('/mcp', this.mcp.router);
        app.use('/api', this.auditDownload.router);
        app.use('/media', this.media.router);
        app.use('/media', this.backupImport.router);

        // Component-types firmware exposes that FM has no renderer for yet.
        app.get(
            '/health/components/coverage',
            requiresServerHealth,
            (_req, res) => {
                safeBuildCoverageResponse(res);
            }
        );
    }
}
