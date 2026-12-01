import {Injectable} from '@nestjs/common';

import {
    excluded,
    method,
    REVIEWED_MOUNTS
} from '../aiAssistantOperationCoverageData.util';

import type {CoverageDecision} from '../../types/aiAssistantOperationCoverageData.types';
import type {ReviewedMount} from '../../types/aiAssistantOperationCoverageDataAi.types';

const INDEX = 'web/index.ts';

/** The reviewed coverage decision of every HTTP route and Fleet event, and the reviewed route mounts. */
@Injectable()
export class OperationCoverageData {
    private static readonly poll = (name: string): CoverageDecision => ({
        disposition: 'mcp_polling_equivalent',
        tool: 'fm_read',
        method: name,
        rationale:
            'MCP has no unsolicited Fleet event stream; this read exposes the durable or current state.',
        action: `Poll ${name}; use the Fleet WebSocket event transport when edge-trigger delivery is required.`
    });

    // Keyed by coverageSourceName of the route's source file.
    public readonly httpDecisions = new Map<string, CoverageDecision>();
    public readonly eventDecisions = new Map<string, CoverageDecision>();
    public readonly reviewedCatalogOnlyMethods = new Set([
        'fleet.Describe',
        'fleetMap.Describe',
        'fleetSummary.Describe'
    ]);
    public readonly reviewedMounts: readonly ReviewedMount[] = REVIEWED_MOUNTS;

    public constructor() {
        this.addHttpDecisions1();
        this.addHttpDecisions2();
        this.addHttpDecisions3();
        this.addHttpDecisions4();
        this.addHttpDecisions5();
        this.addHttpDecisions6();
        this.addHttpDecisions7();
        this.addHttpDecisions8();
        this.addHttpDecisions9();
        this.addHttpDecisions10();
        this.addHttpDecisions11();
        this.addHttpDecisions12();
        this.addHttpDecisions13();
        this.addEventDecisions1();
        this.addEventDecisions2();
        this.addEventDecisions3();
        this.addEventDecisions4();
        this.addEventDecisions5();
    }

    private readonly route = (
        sourceFile: string,
        httpMethod: string,
        path: string,
        decision: CoverageDecision
    ) =>
        this.httpDecisions.set(`${sourceFile}|${httpMethod}|${path}`, decision);

    private readonly routes = (
        sourceFile: string,
        decision: CoverageDecision,
        operations: readonly [string, string][]
    ) =>
        operations.forEach(([verb, path]) => {
            this.route(sourceFile, verb, path, decision);
        });

    private readonly events = (
        names: readonly string[],
        decision: CoverageDecision
    ) =>
        names.forEach((name) => {
            this.eventDecisions.set(name, decision);
        });

    private addHttpDecisions1(): void {
        const {routes, route} = this;
        routes(
            INDEX,
            excluded(
                'static_asset',
                'These paths render the Fleet or admin browser application.',
                'Use the browser UI; MCP operations are exposed through the RPC catalog.'
            ),
            [
                ['GET', '/*splat'],
                ['GET', '/admin/*splat']
            ]
        );
        route(
            'templateReview.ts',
            'GET',
            '/',
            excluded(
                'static_asset',
                'This path lists the private review template UIs in the browser.',
                'Use the browser UI; MCP operations are exposed through the RPC catalog.'
            )
        );
        routes(
            INDEX,
            excluded(
                'operational_endpoint',
                'This is a deployment control-plane contract rather than a tenant operation.',
                'Use the authenticated control-plane client; do not add a generic MCP HTTP caller.'
            ),
            [
                ['GET', '/api/control-plane/deploy-manifest'],
                ['GET', '/api/control-plane/device-usage']
            ]
        );
    }

    private addHttpDecisions2(): void {
        const {routes, route} = this;
        route(
            INDEX,
            'POST',
            '/auth/login_flow',
            excluded(
                'protocol_adapter',
                'This Home Assistant-compatible response advances a device login protocol.',
                'Use the device onboarding protocol; it is not a user-authored Fleet operation.'
            )
        );
        routes(
            INDEX,
            excluded(
                'operational_endpoint',
                'These endpoints are process health, readiness, version, or Prometheus scraper contracts.',
                'Use the deployment health or metrics client; no tenant MCP equivalent is intended.'
            ),
            [
                ['GET', '/health'],
                ['GET', '/health/live'],
                ['GET', '/health/ready'],
                ['GET', '/health/redis'],
                ['GET', '/metrics'],
                ['GET', '/version']
            ]
        );
        routes(
            'webRoutes.wiring.ts',
            excluded(
                'operational_endpoint',
                'These endpoints are process health, readiness, version, or Prometheus scraper contracts.',
                'Use the deployment health or metrics client; no tenant MCP equivalent is intended.'
            ),
            [['GET', '/health/components/coverage']]
        );
    }

    private addHttpDecisions11(): void {
        const {route} = this;
        route(INDEX, 'GET', '/health/db-writes', method('system.DbWrites.Get'));
        route(
            INDEX,
            'POST',
            '/health/db-writes',
            method('system.DbWrites.Set')
        );
        route(
            INDEX,
            'GET',
            '/health/debug-report',
            method('system.Health.GetDebugReport')
        );
        route(INDEX, 'GET', '/health/full', method('system.Health.GetFull'));
        route(
            INDEX,
            'GET',
            '/health/streams',
            method('system.Health.GetStreams')
        );
        route(
            INDEX,
            'POST',
            '/health/log-level',
            method('system.Log.SetLevel')
        );
        route(
            INDEX,
            'GET',
            '/health/log-levels',
            method('system.Log.ListLevels')
        );
    }

    private addHttpDecisions3(): void {
        const {routes, route} = this;
        route(
            INDEX,
            'POST',
            '/health/observability',
            method('system.Observability.Set')
        );
        route(
            INDEX,
            'POST',
            '/health/observability/reset',
            method('system.Observability.Reset')
        );
        route(
            'firmwareFileDownload.controller.ts',
            'GET',
            '/media/firmware-file/:token',
            excluded(
                'protocol_adapter',
                'A device consumes this short-lived firmware download URL without Fleet credentials.',
                'Use firmware.CreateLibraryDownloadUrl to mint the protocol URL.'
            )
        );
        routes(
            INDEX,
            excluded(
                'mcp_transport',
                'This is the raw Fleet JSON-RPC transport behind catalogued MCP calls.',
                'Use fm_read or fm_write with the catalogued method.'
            ),
            [
                ['POST', '/rpc'],
                ['POST', '/rpc/:method']
            ]
        );
    }

    private addHttpDecisions4(): void {
        const {routes, route} = this;
        route(
            INDEX,
            'GET',
            '/rpc/:method',
            excluded(
                'protocol_adapter',
                'The removed GET RPC transport is a 405 compatibility stub.',
                'Use fm_read, fm_write, or POST /rpc.'
            )
        );

        route(
            'deviceGuiOrigin.ts',
            'ALL',
            '/api/device-gui/:sessionId/{*devicePath}',
            excluded(
                'browser_ui',
                'This session-bound reverse proxy renders a physical device web UI.',
                'Use typed device RPC methods for automation; use the browser for the device GUI.'
            )
        );

        routes(
            'apiDocs.ts',
            excluded(
                'mcp_discovery',
                'These endpoints publish generated API documentation and embedded-app metadata.',
                'Use list_methods and get_api_method for bounded MCP discovery.'
            ),
            [
                ['GET', '/'],
                ['GET', '/embedded-apps'],
                ['GET', '/openapi.json']
            ]
        );
    }

    private addHttpDecisions5(): void {
        const {routes, route} = this;
        route(
            'assetUploadRoutes.ts',
            'GET',
            '/assets/:id',
            method('asset.ReadChunk')
        );
        route(
            'assetUploadRoutes.ts',
            'POST',
            '/uploads/asset',
            method('asset.Upload')
        );
        routes(
            'auditDownload.controller.ts',
            method('fileTransfer.ReadChunk'),
            [
                ['POST', '/audit-log/download-ticket/:filename'],
                ['GET', '/audit-log/download/:filename'],
                ['GET', '/exports/download/:filename'],
                ['GET', '/reports/download/:filename']
            ]
        );
    }

    private addHttpDecisions12(): void {
        const {routes, route} = this;
        routes(
            'authSession.ts',
            excluded(
                'identity_session',
                'These endpoints create or clear the browser session cookie.',
                'Authenticate the MCP transport with its supported bearer credential.'
            ),
            [
                ['DELETE', '/'],
                ['POST', '/']
            ]
        );
        route(
            'backupImport.ts',
            'POST',
            '/importBackup',
            method('fileTransfer.Begin')
        );
        routes(
            'device-proxy.ts',
            excluded(
                'protocol_adapter',
                'These routes proxy camera, device-info, or GUI traffic to a device LAN address.',
                'Use typed camera/device RPCs where catalogued; keep streaming and GUI traffic on this bounded proxy.'
            ),
            [
                ['GET', '/:shellyID/camera/:componentId/snapshot'],
                ['POST', '/:shellyID/camera/streamer/stop'],
                ['GET', '/:shellyID/gui-debug'],
                ['GET', '/:shellyID/info'],
                ['POST', '/devices/:deviceId/gui-session'],
                ['GET', '/devices/:deviceId/info']
            ]
        );
    }

    private addHttpDecisions6(): void {
        const {routes, route} = this;
        route(
            'emailAssetsRoutes.ts',
            'POST',
            '/email-assets',
            method('fileTransfer.Begin')
        );
        route(
            'emailAssetsRoutes.ts',
            'GET',
            '/email-assets/:id',
            method('fileTransfer.ReadChunk')
        );
        route(
            'firmwareUpload.controller.ts',
            'POST',
            '/media/uploadFirmwareFile',
            method('fileTransfer.Begin')
        );
        route(
            'floorPlanUploadRoutes.ts',
            'POST',
            '/floor-plan',
            method('fileTransfer.Begin')
        );
        routes(
            'automationHooks.ts',
            excluded(
                'external_callback',
                'Outside services call Node-RED webhooks here; the Node-RED node checks each hook secret.',
                'Point the outside service at this URL; agents inspect the flow through automation.GetActivity.'
            ),
            [
                ['GET', '/:hookId'],
                ['POST', '/:hookId'],
                ['PUT', '/:hookId']
            ]
        );
        route(
            'grafanaAlertWebhookRoutes.ts',
            'POST',
            '/alert-webhook/:orgId',
            excluded(
                'external_callback',
                'Grafana pushes signed alert state into Fleet on this inbound callback.',
                'Configure Grafana to call this endpoint; agents inspect resulting alert.Instance records.'
            )
        );
    }

    private addHttpDecisions7(): void {
        const {routes, route} = this;
        routes(
            'mcp.ts',
            excluded(
                'mcp_transport',
                'These are the Streamable HTTP MCP session operations themselves.',
                'Use an MCP SDK; do not recurse through a generic HTTP tool.'
            ),
            [
                ['DELETE', '/'],
                ['GET', '/'],
                ['POST', '/']
            ]
        );
        route(
            'mediaRoutes.ts',
            'GET',
            '/getAllBackgrounds',
            method('media.Background.List')
        );
        routes('mediaRoutes.ts', method('media.Background.Delete'), [
            ['GET', '/deleteBackground'],
            ['POST', '/deleteBackground']
        ]);
        route(
            'mediaRoutes.ts',
            'GET',
            '/getAllReportImages',
            method('media.ReportImage.List')
        );
    }

    private addHttpDecisions13(): void {
        const {route} = this;
        route(
            'mediaRoutes.ts',
            'POST',
            '/uploadBackground',
            method('fileTransfer.Begin')
        );
        route(
            'mediaRoutes.ts',
            'POST',
            '/uploadProfilePic',
            method('fileTransfer.Begin')
        );
        route(
            'mediaRoutes.ts',
            'POST',
            '/uploadReportImage',
            method('fileTransfer.Begin')
        );
        route(
            'webRoutes.wiring.ts',
            'POST',
            '/node-red/session',
            excluded(
                'browser_ui',
                'This exchanges Fleet authentication for a Node-RED editor session cookie and renews it.',
                'Use automation.Graph methods for graph authoring; use this route only for the editor UI.'
            )
        );
    }

    private addHttpDecisions8(): void {
        const {routes, route} = this;
        route(
            'webRoutes.wiring.ts',
            'DELETE',
            '/node-red/session',
            excluded(
                'identity_session',
                'This ends the Node-RED editor browser session on logout.',
                'Authenticate the MCP transport with its supported bearer credential.'
            )
        );
        route(
            'oauthEmail.ts',
            'GET',
            '/callback/email',
            excluded(
                'external_callback',
                'The email provider completes OAuth through this state-bound redirect.',
                'Start OAuth through notification.OAuth.Start and let the provider call this URL.'
            )
        );
        route(
            'providerReceipts.ts',
            'POST',
            '/provider-receipts/:provider',
            excluded(
                'external_callback',
                'Notification providers deliver signed delivery receipts here.',
                'Inspect delivery state through notification.History methods.'
            )
        );
        route(
            'tariffLivePush.ts',
            'POST',
            '/tariff/live/:token',
            excluded(
                'external_callback',
                'A configured tariff source pushes signed live prices to this tokenized endpoint.',
                'Inspect tariff state through catalogued tariff reads.'
            )
        );
    }

    private addHttpDecisions9(): void {
        const {routes} = this;
        routes(
            'uploadAssetsRoutes.ts',
            excluded(
                'static_asset',
                'These authenticated routes serve previously stored browser media.',
                'Use fileTransfer.ReadChunk for agent-safe bounded binary reads.'
            ),
            [
                ['GET', '/uploads/backgrounds/*assetPath'],
                ['GET', '/uploads/profilePics/*assetPath'],
                ['GET', '/uploads/reportImages/*assetPath']
            ]
        );
        routes(
            'zitadelActions.ts',
            excluded(
                'external_callback',
                'Zitadel calls these signed lifecycle webhooks and their dedicated health probe.',
                'Configure Zitadel Actions; use user methods for operator-initiated identity changes.'
            ),
            [
                ['POST', '/grant-removed'],
                ['GET', '/healthz'],
                ['POST', '/user-removed']
            ]
        );
    }

    private addHttpDecisions10(): void {
        const {routes, route} = this;
        routes(
            'organizationDeletionStatus.ts',
            excluded(
                'identity_session',
                'Deletion receipts require fresh global human identity after tenant access ends.',
                'Use the authenticated organization closure receipt page.'
            ),
            [
                ['GET', '/:operationId'],
                ['POST', '/receipts']
            ]
        );
        route(
            'organizationExport.ts',
            'GET',
            '/organization/exports/:id',
            excluded(
                'browser_ui',
                'Streams a prepared ZIP to its freshly authorized original requester.',
                'Prepare with organization.RequestExport and use the authenticated browser download.'
            )
        );
    }

    private addEventDecisions1(): void {
        const {events} = this;
        events(
            ['Alert.Created', 'Alert.Resolved', 'Alert.Updated'],
            OperationCoverageData.poll('alert.Instance.List')
        );
        events(
            ['Alert.RuleCreated', 'Alert.RuleDeleted', 'Alert.RuleUpdated'],
            OperationCoverageData.poll('alert.Rule.List')
        );
        events(
            ['BTHome.ControlLearning'],
            OperationCoverageData.poll('bthome.Control.GetLearningState')
        );
        events(
            ['BTHome.ControlsUpdated'],
            OperationCoverageData.poll('bthome.Control.List')
        );
        events(
            ['BTHome.DiscoveryDone', 'BTHome.DiscoveryResult'],
            OperationCoverageData.poll('bthome.ListDiscovered')
        );
        events(
            [
                'Certificate.Created',
                'Certificate.Deleted',
                'Certificate.Expiring',
                'Certificate.Updated'
            ],
            OperationCoverageData.poll('certificate.List')
        );
        events(
            ['Certificate.JobUpdated', 'Certificate.PushRow'],
            OperationCoverageData.poll('certificate.ListPushes')
        );
        events(
            [
                'Channel.AutoDisabled',
                'Channel.Created',
                'Channel.Deleted',
                'Channel.HealthReset',
                'Channel.Updated'
            ],
            OperationCoverageData.poll('channel.List')
        );
    }

    private addEventDecisions2(): void {
        const {events} = this;
        events(
            ['Console.Log'],
            excluded(
                'protocol_adapter',
                'Console.Log is an ephemeral device event and has no durable Fleet record.',
                'Use the authenticated Fleet WebSocket event transport when live console delivery is required.'
            )
        );
        events(
            ['Credential.Changed'],
            OperationCoverageData.poll('credential.List')
        );
        events(
            ['Credential.PushRow'],
            OperationCoverageData.poll('credential.ListPushes')
        );
        events(
            [
                'Dashboard.Created',
                'Dashboard.Deleted',
                'Dashboard.ItemsChanged',
                'Dashboard.OrderChanged',
                'Dashboard.SettingsChanged',
                'Dashboard.Updated'
            ],
            OperationCoverageData.poll('dashboard.List')
        );
        events(
            [
                'Destination.Created',
                'Destination.Deleted',
                'Destination.MembersAdded',
                'Destination.MembersRemoved',
                'Destination.Updated'
            ],
            OperationCoverageData.poll('notification.Destination.List')
        );
        events(
            ['Device.RelationshipsChanged'],
            OperationCoverageData.poll('device.Relationships.Query')
        );
        events(
            ['DeviceEvent.Change'],
            OperationCoverageData.poll('deviceevents.Query')
        );
    }

    private addEventDecisions3(): void {
        const {events} = this;
        events(
            ['Entity.Added', 'Entity.Removed', 'Entity.Updated'],
            OperationCoverageData.poll('entity.List')
        );
        events(
            ['Entity.Event'],
            excluded(
                'protocol_adapter',
                'Entity.Event is an edge-triggered device event without a guaranteed durable replay record.',
                'Use the Fleet WebSocket event transport; poll entity.Get only for current state.'
            )
        );
        events(
            [
                'Group.Created',
                'Group.Deleted',
                'Group.MembersAdded',
                'Group.MembersRemoved',
                'Group.Updated'
            ],
            OperationCoverageData.poll('group.List')
        );
        events(
            ['Job.UnitUpdated', 'Job.Updated'],
            OperationCoverageData.poll('job.Get')
        );
        events(
            [
                'Location.AssignmentRemoved',
                'Location.AssignmentSet',
                'Location.AssignmentsSet',
                'Location.Created',
                'Location.Deleted',
                'Location.Updated'
            ],
            OperationCoverageData.poll('location.List')
        );
    }

    private addEventDecisions4(): void {
        const {events} = this;
        events(
            ['Notification.Created', 'Notification.ReadStateChanged'],
            OperationCoverageData.poll('notification.Inbox.List')
        );
        events(
            ['Notification.DeliveryUpdated'],
            OperationCoverageData.poll('notification.History.List')
        );
        events(
            ['Organization.ProfileUpdated'],
            OperationCoverageData.poll('organization.GetProfile')
        );
        events(
            ['Persona.Created', 'Persona.Deleted', 'Persona.Updated'],
            OperationCoverageData.poll('persona.List')
        );
        events(
            ['Report.Anomaly', 'Report.Progress', 'Report.Ready'],
            OperationCoverageData.poll('report.GetReport')
        );
        events(
            [
                'Shelly.Connect',
                'Shelly.Delete',
                'Shelly.Disconnect',
                'Shelly.Info',
                'Shelly.OtaProgress',
                'Shelly.Presence',
                'Shelly.PresenceTrack',
                'Shelly.Settings',
                'Shelly.Status'
            ],
            OperationCoverageData.poll('device.Get')
        );
    }

    private addEventDecisions5(): void {
        const {events} = this;
        events(
            ['Shelly.Message'],
            excluded(
                'protocol_adapter',
                'Shelly.Message is the raw device protocol envelope and is not a stable agent contract.',
                'Use typed device/entity methods; use Fleet WebSocket diagnostics only when the raw envelope is required.'
            )
        );
        events(
            [
                'Tag.Assigned',
                'Tag.Created',
                'Tag.Deleted',
                'Tag.Unassigned',
                'Tag.Updated'
            ],
            OperationCoverageData.poll('tag.List')
        );
        events(
            ['User.Created', 'User.Deleted', 'User.Updated'],
            OperationCoverageData.poll('user.ListZitadelUsers')
        );
        events(
            [
                'UserGroup.Created',
                'UserGroup.Deleted',
                'UserGroup.MembersAdded',
                'UserGroup.MembersRemoved',
                'UserGroup.Updated'
            ],
            OperationCoverageData.poll('user_group.List')
        );
        events(
            ['Variables.Changed'],
            OperationCoverageData.poll('variables.List')
        );
        events(
            ['WaitingRoomEvent.Accepted', 'WaitingRoomEvent.Denied'],
            OperationCoverageData.poll('waitingroom.List')
        );
    }
}
