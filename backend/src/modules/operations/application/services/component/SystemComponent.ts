import {Injectable} from '@nestjs/common';

import {DEV_MODE} from '../../../../../platform/config';
import {tuning} from '../../../../../platform/config/tuning';
import * as Observability from '../../../../../platform/observability/Observability';
import {
    readBrowserResources,
    recordBrowserResources
} from '../../../../../platform/observability/services/browserResources';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import Component from '../../../../../platform/rpc/component/Component';
import * as Commander from '../../../../../platform/rpc/services/Commander';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {isSaasMode} from '../../../../../platform/shared/saasMode';
import {
    getDbWrites,
    getDebugReport,
    getFullHealth,
    getLogLevels,
    getStreamsHealth,
    resetObservability,
    setDbWrites,
    setLogLevel,
    setObservability
} from '../../../../../platform/shared/services/systemControls';
import {ClientConnections} from '../../../../../platform/web/services/ws/webClientConnections.service';
import {SessionStreamRegistry} from '../../../../../platform/web/services/ws/webSessionStreamRegistry.service';
import {
    type BrowserResourceReport,
    type EntityCapabilityDescribe,
    SYSTEM_BOOTSTRAP_PARAMS_SCHEMA,
    SYSTEM_DESCRIBE,
    SYSTEM_GET_BROWSER_RESOURCES_PARAMS_SCHEMA,
    SYSTEM_GET_SLOW_BUILDS_PARAMS_SCHEMA,
    SYSTEM_GET_SLOW_CLIENTS_PARAMS_SCHEMA,
    SYSTEM_GET_SLOW_DEVICE_COMMANDS_PARAMS_SCHEMA,
    SYSTEM_GET_SLOW_RPCS_PARAMS_SCHEMA,
    SYSTEM_GET_TOPOLOGY_DIFF_PARAMS_SCHEMA,
    SYSTEM_GET_VARIABLES_PARAMS_SCHEMA,
    SYSTEM_HEALTH_GET_HISTORY_PARAMS_SCHEMA,
    SYSTEM_SUBMIT_TELEMETRY_PARAMS_SCHEMA,
    type SystemDescribeOutput,
    type SystemHealthGetHistoryParams
} from '../../../../../types/api/system';
import {
    SystemBootstrapParamsSchemaDto,
    SystemDbWritesSetParamsSchemaDto,
    SystemGetConnectionInspectorParamsSchemaDto,
    SystemGetModuleHistoryParamsSchemaDto,
    SystemLogSetLevelParamsSchemaDto,
    SystemObservabilitySetParamsSchemaDto,
    SystemSubscribeParamsSchemaDto,
    SystemUnsubscribeParamsSchemaDto
} from '../../../../../types/api/system.params.dto';
import {DevicesEntityCapabilitiesFacade} from '../../../../devices/public/facade/devices.entityCapabilities.facade';
import {DevicesEventsFacade} from '../../../../devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '../../../../devices/public/facade/devices.registry.facade';
import {identityAccess} from '../../../../identity-access/public/facade/identityAccess.facade';
import {organization} from '../../../../organization/public/facade/organization.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {json_rpc_event} from '../../../../../platform/rpc/types';
import type {ConnectionContext} from '../../../../../platform/web/services/ws/webConnectionContext.service';
import type {event_data_t} from '../../../../devices/public/types/devices.eventData.types';

// Allowed shape for telemetry keys; cardinality cap lives in tuning.
const TELEMETRY_KEY_RE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const SESSION_EVENT_DELIVERIES = Symbol('sessionEventDeliveries');

function markSessionEventDelivery(
    eventData: event_data_t,
    connectionId: string,
    eventName: string,
    payload: string
): boolean {
    const deliveryState = eventData as event_data_t & {
        [SESSION_EVENT_DELIVERIES]?: Set<string>;
    };
    let delivered = deliveryState[SESSION_EVENT_DELIVERIES];
    if (!delivered) {
        delivered = new Set<string>();
        deliveryState[SESSION_EVENT_DELIVERIES] = delivered;
    }
    const key = `${connectionId}\0${eventName}\0${payload}`;
    if (delivered.has(key)) return false;
    delivered.add(key);
    return true;
}

function controlError(err: unknown): RpcError {
    return RpcError.InvalidParams(
        err instanceof Error ? err.message : String(err)
    );
}

@Injectable()
export default class SystemComponent extends Component<any> {
    #knownTelemetryKeys = new Set<string>();

    constructor(
        private readonly sessionStreams: SessionStreamRegistry,
        private readonly connections: ClientConnections,
        private readonly entityCapabilities: DevicesEntityCapabilitiesFacade,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        super('system', {auto_apply_config: false});
    }

    protected override configureMethods(): void {
        this.methods.delete('setconfig');
        // Legacy alias for external clients (plugins, Node-RED) that
        // still call `fleetmanager.getstatus` / `fleetmanager.getconfig`.
        // `@Component.Alias` covers decorator-declared methods only; the
        // base-class `getstatus` / `getconfig` need this imperative hook.
        this.addAlias('fleetmanager.getstatus', 'system.getstatus');
        this.addAlias('fleetmanager.getconfig', 'system.getconfig');
    }

    @Component.NoAudit
    @Component.Expose('Bootstrap')
    @Component.NoPermissions
    async bootstrap(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return await organization.buildSystemBootstrap(sender);
    }

    @Component.NoAudit
    @Component.Expose('GetVariables')
    @Component.Alias('fleetmanager.getvariables')
    @Component.NoPermissions
    getVariables(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_GET_VARIABLES_PARAMS_SCHEMA
        );
        return {
            'login-strategy': DEV_MODE ? 'local' : 'zitadel-introspection',
            'dev-mode': DEV_MODE
        };
    }

    // Replace browser snapshots so retries never increment cumulative readings.
    @Component.NoAudit
    @Component.Expose('SubmitTelemetry')
    @Component.CheckPermissions(identityAccess.canUseAuthenticatedRead)
    submitTelemetry(
        rawParams: unknown,
        sender: Caller,
        ctx?: ConnectionContext
    ): void {
        const params = validateOrThrow<{
            browserResources?: BrowserResourceReport | null;
            counts?: Record<string, number>;
            clicks?: number;
            wsTelemetry?: {
                patchBufferMaxDepth?: number;
                droppedFrameCount?: number;
                rafFrameTimeMaxMs?: number;
            };
        }>(rawParams ?? {}, SYSTEM_SUBMIT_TELEMETRY_PARAMS_SCHEMA);
        const {counts, clicks, wsTelemetry} = params;
        if (params.browserResources !== undefined) {
            if (
                !ctx ||
                ctx.signal.aborted ||
                !ctx.isResumable ||
                ctx.sender !== sender
            ) {
                throw RpcError.Unavailable(
                    'browser_telemetry',
                    'A live authenticated WebSocket is required'
                );
            }
            const snapshot = params.browserResources;
            if (
                snapshot &&
                new Set(
                    snapshot.pages.map((row) => `${row.page}:${row.visibility}`)
                ).size !== snapshot.pages.length
            ) {
                throw RpcError.InvalidParams(
                    'Duplicate browser feature window'
                );
            }
            // JSON schema bounds let NaN through; an in-process caller can send it.
            if (
                snapshot?.pages.some((row) =>
                    Object.values(row).some(
                        (v) => typeof v === 'number' && !Number.isFinite(v)
                    )
                )
            ) {
                throw RpcError.InvalidParams('Non-finite browser measurement');
            }
            if (this.observabilityRecorder.getLevel() >= 2)
                recordBrowserResources(ctx, snapshot);
        }
        if (counts && typeof counts === 'object') {
            for (const [key, val] of Object.entries(counts)) {
                if (
                    typeof val !== 'number' ||
                    !Number.isFinite(val) ||
                    val <= 0
                )
                    continue;
                if (!TELEMETRY_KEY_RE.test(key)) continue;
                if (
                    !this.#knownTelemetryKeys.has(key) &&
                    this.#knownTelemetryKeys.size >=
                        tuning.observability.telemetryMaxKeys
                ) {
                    continue;
                }
                this.#knownTelemetryKeys.add(key);
                this.observabilityRecorder.incrementApplicationEvent(
                    `ui_${key}`,
                    val
                );
            }
        }
        if (
            typeof clicks === 'number' &&
            Number.isFinite(clicks) &&
            clicks > 0
        ) {
            this.observabilityRecorder.incrementApplicationEvent(
                'ui_clicks_total',
                clicks
            );
        }
        // WS telemetry is a bounded application-event stream. The frontend
        // submits one aggregate per flush window; no dynamic metric names are
        // created from these keys.
        if (wsTelemetry && typeof wsTelemetry === 'object') {
            const depth = wsTelemetry.patchBufferMaxDepth;
            const dropped = wsTelemetry.droppedFrameCount;
            const rafMs = wsTelemetry.rafFrameTimeMaxMs;
            if (
                typeof depth === 'number' &&
                Number.isFinite(depth) &&
                depth >= 0
            ) {
                this.observabilityRecorder.incrementApplicationEvent(
                    'ui_ws_patch_buffer_max_depth',
                    depth
                );
            }
            if (
                typeof dropped === 'number' &&
                Number.isFinite(dropped) &&
                dropped > 0
            ) {
                this.observabilityRecorder.incrementApplicationEvent(
                    'ui_ws_dropped_frame_count',
                    dropped
                );
            }
            if (
                typeof rafMs === 'number' &&
                Number.isFinite(rafMs) &&
                rafMs > 0
            ) {
                this.observabilityRecorder.incrementApplicationEvent(
                    'ui_ws_raf_frame_time_max_ms',
                    Math.round(rafMs)
                );
            }
        }
    }

    @Component.NoAudit
    @Component.Expose('GetBrowserResources')
    @Component.CheckPermissions((sender) =>
        identityAccess.hasTenantAdminAuthorityFor(
            sender,
            'organizations',
            'read'
        )
    )
    getBrowserResources(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<{limit?: number}>(
            rawParams ?? {},
            SYSTEM_GET_BROWSER_RESOURCES_PARAMS_SCHEMA
        );
        const organizationId = sender.getOrganizationId();
        if (isSaasMode() && !organizationId)
            throw RpcError.InvalidParams('Organization scope is required');
        return readBrowserResources({
            owners: this.connections.listAll(),
            organizationId,
            enabled: this.observabilityRecorder.getLevel() >= 2,
            limit: params.limit ?? 20
        });
    }

    @Component.NoAudit
    @Component.Expose('Subscribe', {params: SystemSubscribeParamsSchemaDto})
    @Component.Alias('fleetmanager.subscribe')
    @Component.CheckPermissions(identityAccess.canUseAuthenticatedRead)
    async subscribe(
        params: SystemSubscribeParamsSchemaDto,
        sender: Caller,
        ctx?: ConnectionContext
    ) {
        const events = params.events;
        const options = params.options as Record<string, any> | undefined;
        const subscribedEvents: [string, number][] = [];

        // HTTP /rpc has no ctx; only WS callers can subscribe.
        if (!ctx) {
            throw RpcError.Unavailable(
                'telemetry_channel',
                'System.Subscribe requires a websocket transport'
            );
        }
        const {sink, capture, connectionId, resyncRequired} =
            await this.sessionStreams.getSessionStream(ctx, {
                connectionId: params.connectionId,
                lastSeenStreamId: params.lastSeenStreamId
            });
        for (const event of events) {
            const eventOptions = options?.events?.[event];
            const shellyIDs = options?.shellyIDs;
            // Per-event path filter. Server emits only field-level dot-paths
            // the subscriber declared; absent = today's full payload.
            const paths = Array.isArray(eventOptions?.paths)
                ? eventOptions.paths.filter(
                      (p: unknown): p is string =>
                          typeof p === 'string' && p.length > 0
                  )
                : undefined;
            const event_id = this.devicesEvents.addEventListener(
                sender,
                event,
                {...eventOptions, shellyIDs, paths},
                (evt: json_rpc_event, eventData: event_data_t) => {
                    // Keeps recording through the resume grace after close.
                    if (!capture.accepts()) return;
                    const payload =
                        eventData?.serialized || JSON.stringify(evt);
                    if (
                        !markSessionEventDelivery(
                            eventData,
                            connectionId,
                            event,
                            payload
                        )
                    ) {
                        return;
                    }
                    // Fire-and-forget; either streams to Redis or sends direct.
                    void sink.append(event, payload);
                }
            );
            subscribedEvents.push([event, event_id]);
            this.logger.mark(
                'added event event_name:[%s] event_id:[%s] options:[%s]',
                event,
                event_id,
                eventOptions
            );
            // Widget data contract: a subscription that declares component
            // paths is a scoped dashboard feed. Count it and log its size so we
            // can see how tightly each page scopes its live data.
            if (paths && paths.length > 0) {
                this.observabilityRecorder.incrementLabeledCounter(
                    'widget_contract_subscriptions',
                    {event}
                );
                this.logger.debug(
                    'widget-contract subscription event:[%s] devices:[%d] paths:[%d]',
                    event,
                    Array.isArray(shellyIDs) ? shellyIDs.length : 0,
                    paths.length
                );
            }
        }
        // Drain exactly this call's listener ids when capture ends.
        capture.onRelease(() => {
            for (const [eventName, id] of subscribedEvents) {
                this.devicesEvents.removeEventListener(id, eventName);
            }
        });
        // Our listeners exist now, so a resumed session's old ones can go.
        capture.releasePredecessor();

        // Pre-warm device access cache (fire-and-forget, non-blocking).
        // Eliminates async DB fallback in EventDistributor hot loop for
        // first events. Log warn on failure so cold-cache slowness shows up
        // in monitoring instead of an unexplained latency bump.
        if (!sender.hasUnrestrictedDeviceRead()) {
            const allIds = Array.from(this.devicesRegistry.getAllShellyIDs());
            sender.filterAccessibleDevices(allIds).catch((err) => {
                this.logger.warn(
                    'access-cache pre-warm failed user=%s',
                    sender.getUserId() ?? '<anon>',
                    {err}
                );
            });
        }

        return {
            ids: subscribedEvents.map(([, id]) => id),
            connectionId,
            ...(resyncRequired ? {resyncRequired} : {})
        };
    }

    @Component.NoAudit
    @Component.Expose('Unsubscribe', {params: SystemUnsubscribeParamsSchemaDto})
    @Component.Alias('fleetmanager.unsubscribe')
    @Component.CheckPermissions(identityAccess.canUseAuthenticatedRead)
    unsubscribe(params: SystemUnsubscribeParamsSchemaDto) {
        this.logger.debug('unsubscribing', params.ids.join(','));
        params.ids.forEach((id) => {
            this.devicesEvents.removeEventListener(id, '');
        });
    }

    // One-call bootstrap of the full self-describing contract across every
    // component. Each component's own Describe is called directly — this
    // avoids per-component audit rows and permission prompts on the
    // aggregate itself.
    @Component.NoAudit
    @Component.Expose('Describe', {params: SystemBootstrapParamsSchemaDto})
    @Component.NoPermissions
    async describe(
        _params: SystemBootstrapParamsSchemaDto,
        sender: Caller
    ): Promise<SystemDescribeOutput> {
        const components: Record<string, unknown> = {};
        for (const [name, comp] of Commander.getComponents().entries()) {
            if (comp === this) continue;
            const output = await comp.tryGetDescribe(sender);
            if (output !== undefined) components[name] = output;
        }
        const entityCapabilities: Record<string, EntityCapabilityDescribe> = {};
        for (const type of this.entityCapabilities.listRegisteredEntityTypes()) {
            entityCapabilities[type] = {
                shellyComponent:
                    this.entityCapabilities.shellyComponentByEntityType(type) ??
                    null,
                actions: this.entityCapabilities
                    .actionsForEntityType(type)
                    .map((action) => ({
                        action,
                        rpc:
                            this.entityCapabilities.shellyMethodForAction(
                                type,
                                action
                            ) ?? ''
                    }))
            };
        }
        return {...SYSTEM_DESCRIBE, components, entityCapabilities};
    }

    @Component.NoAudit
    @Component.Expose('Health.GetFull')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    async healthGetFull(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return await getFullHealth();
    }

    @Component.NoAudit
    @Component.Expose('GetTopology')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getTopology(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return this.observabilityRecorder.getCachedTopologySnapshot();
    }

    @Component.NoAudit
    @Component.Expose('ListConnections')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    listConnections(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        const all = this.connections.listAll();
        return {
            connections: all.map((ctx) => ({
                connectionId: ctx.connectionId,
                user: ctx.user?.username ?? null,
                organizationId: ctx.sender.getOrganizationId() ?? null,
                connectedAt: ctx.connectedAt,
                ageSec: Math.floor((Date.now() - ctx.connectedAt) / 1000)
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('GetConnectionInspector', {
        params: SystemGetConnectionInspectorParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getConnectionInspector(p: SystemGetConnectionInspectorParamsSchemaDto) {
        const ctx = this.connections.byConnectionId(p.connectionId);
        if (!ctx) {
            throw RpcError.InvalidParams(
                `connection ${p.connectionId} not found`
            );
        }
        return {
            connectionId: ctx.connectionId,
            user: ctx.user?.username ?? null,
            organizationId: ctx.sender.getOrganizationId() ?? null,
            connectedAt: ctx.connectedAt,
            ageSec: Math.floor((Date.now() - ctx.connectedAt) / 1000),
            recentEvents: ctx.recentEvents().map((e) => ({
                kind: e.kind,
                method: e.method,
                ts: e.ts,
                ms: e.ms ?? null
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('GetTopologyDiff')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getTopologyDiff(params: unknown) {
        const p = validateOrThrow<{windowMin?: number}>(
            params ?? {},
            SYSTEM_GET_TOPOLOGY_DIFF_PARAMS_SCHEMA
        );
        return this.observabilityRecorder.getTopologyDiff(p.windowMin ?? 5);
    }

    @Component.NoAudit
    @Component.Expose('GetModuleHistory', {
        params: SystemGetModuleHistoryParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getModuleHistory(p: SystemGetModuleHistoryParamsSchemaDto) {
        return {
            samples: this.observabilityRecorder.getModuleHistory(
                p.name,
                p.windowSec ?? 300
            )
        };
    }

    @Component.NoAudit
    @Component.Expose('GetSlowRpcs')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getSlowRpcs(params: unknown) {
        const p = validateOrThrow<{windowSec?: number; limit?: number}>(
            params ?? {},
            SYSTEM_GET_SLOW_RPCS_PARAMS_SCHEMA
        );
        const entries = this.observabilityRecorder.getSlowRpcs({
            windowSec: p.windowSec ?? 300,
            limit: p.limit ?? 50
        });
        return {
            entries: entries.map((e) => ({
                method: e.method,
                ms: e.ms,
                ts: e.ts,
                sender: e.sender ?? null,
                senderType: e.senderType ?? 'user',
                organizationId: e.organizationId ?? null,
                p95Ms: this.observabilityRecorder.getRpcMethodP95(e.method)
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('GetSlowBuilds')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getSlowBuilds(params: unknown) {
        const p = validateOrThrow<{windowSec?: number; limit?: number}>(
            params ?? {},
            SYSTEM_GET_SLOW_BUILDS_PARAMS_SCHEMA
        );
        const entries = this.observabilityRecorder.querySlowBuilds({
            windowSec: p.windowSec ?? 300,
            limit: p.limit ?? 50
        });
        return {
            entries: entries.map((e) => ({
                shellyID: e.shellyID,
                totalMs: e.totalMs,
                componentPages: e.componentPages,
                ts: e.ts,
                stages: e.stages.map((s) => ({name: s.name, ms: s.ms}))
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('GetSlowDeviceCommands')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getSlowDeviceCommands(params: unknown) {
        const p = validateOrThrow<{windowSec?: number; limit?: number}>(
            params ?? {},
            SYSTEM_GET_SLOW_DEVICE_COMMANDS_PARAMS_SCHEMA
        );
        const entries = Observability.querySlowDeviceCommands({
            windowSec: p.windowSec ?? 300,
            limit: p.limit ?? 50
        });
        return {
            entries: entries.map((e) => ({
                label: e.label,
                method: e.method,
                ms: e.ms,
                outcome: e.outcome,
                ts: e.ts
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('GetSlowClients')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    getSlowClients(params: unknown) {
        const p = validateOrThrow<{windowSec?: number; limit?: number}>(
            params ?? {},
            SYSTEM_GET_SLOW_CLIENTS_PARAMS_SCHEMA
        );
        const entries = Observability.queryStrugglingClients({
            windowSec: p.windowSec ?? 300,
            limit: p.limit ?? 50
        });
        return {
            entries: entries.map((e) => ({
                clientId: e.clientId,
                bufferedBytes: e.bufferedBytes,
                action: e.action,
                ts: e.ts
            }))
        };
    }

    @Component.NoAudit
    @Component.Expose('Health.GetDebugReport')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    healthGetDebugReport(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return getDebugReport();
    }

    @Component.NoAudit
    @Component.Expose('Health.GetStreams')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    async healthGetStreams(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return await getStreamsHealth();
    }

    // Ring of getMetrics() snapshots — sparkline source for the monitoring
    // page. Replaces the legacy unauthenticated GET /health/history route.
    @Component.NoAudit
    @Component.Expose('Health.GetHistory')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    healthGetHistory(params: unknown) {
        const p = validateOrThrow<SystemHealthGetHistoryParams>(
            params ?? {},
            SYSTEM_HEALTH_GET_HISTORY_PARAMS_SCHEMA
        );
        const ring =
            p.range === '24h'
                ? this.observabilityRecorder.getCoarseMetricHistory()
                : this.observabilityRecorder.getMetricHistory();
        // 15 minutes of 5 s snapshots.
        const entries = p.range === '15m' ? ring.slice(-180) : ring;
        return {
            history: p.points
                ? this.observabilityRecorder.downsampleHistory(
                      entries,
                      p.points
                  )
                : [...entries]
        };
    }

    @Component.NoAudit
    @Component.Expose('DbWrites.Get')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    dbWritesGet(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return getDbWrites();
    }

    @Component.Expose('DbWrites.Set', {
        params: SystemDbWritesSetParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canUsePlatformAdmin)
    dbWritesSet(p: SystemDbWritesSetParamsSchemaDto) {
        try {
            return setDbWrites(p.disabled);
        } catch (err) {
            throw controlError(err);
        }
    }

    @Component.Expose('Observability.Set', {
        params: SystemObservabilitySetParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canUsePlatformAdmin)
    observabilitySet(p: SystemObservabilitySetParamsSchemaDto) {
        try {
            return setObservability(p);
        } catch (err) {
            throw controlError(err);
        }
    }

    @Component.Expose('Observability.Reset')
    @Component.CheckPermissions(identityAccess.canUsePlatformAdmin)
    observabilityReset(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return resetObservability();
    }

    @Component.NoAudit
    @Component.Expose('Log.ListLevels')
    @Component.CheckPermissions(identityAccess.canReadServerHealth)
    logListLevels(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            SYSTEM_BOOTSTRAP_PARAMS_SCHEMA
        );
        return getLogLevels();
    }

    @Component.Expose('Log.SetLevel', {
        params: SystemLogSetLevelParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canUsePlatformAdmin)
    logSetLevel(p: SystemLogSetLevelParamsSchemaDto) {
        try {
            return setLogLevel(p);
        } catch (err) {
            throw controlError(err);
        }
    }

    // System-wide aggregates: readable by any authenticated user. Admin
    // (including `CommandSender.INTERNAL`, which has no `username`) bypasses
    // the sentinel check.
    protected override async checkPermissions(
        sender: Caller,
        method: string,
        params?: any
    ): Promise<boolean> {
        if (
            method === 'getstatus' ||
            method === 'getconfig' ||
            method === 'listmethods'
        ) {
            if (identityAccess.hasTenantAdminAuthority(sender)) return true;
            const user = sender.getUser();
            return (
                !!user &&
                user.username !== identityAccess.unauthorizedUser().username
            );
        }
        return await super.checkPermissions(sender, method, params);
    }

    // The base Component's addDefaultMethods registers getstatus/getconfig
    // wrappers that discard `sender`. Re-register here with sender-aware
    // wrappers so the aggregate can hide internal component names from
    // non-admins.
    protected override addDefaultMethods(configMethods: boolean) {
        super.addDefaultMethods(configMethods);
        if (!configMethods) return;
        this.methods.set('getstatus', {
            exec: (_params, sender) =>
                this.#aggregate(
                    'getstatus',
                    (n) => Commander.getStatus(n, sender),
                    sender
                ),
            checkParams: () => true,
            checkPermissions: (sender, params) =>
                this.checkPermissions(sender, 'getstatus', params),
            noAudit: true
        });
        this.methods.set('getconfig', {
            exec: (_params, sender) =>
                this.#aggregate(
                    'getconfig',
                    (n) => Commander.getConfig(n, sender),
                    sender
                ),
            checkParams: () => true,
            checkPermissions: (sender, params) =>
                this.checkPermissions(sender, 'getconfig', params),
            noAudit: true
        });
    }

    /**
     * Walks every registered component, collects each one's status/config,
     * and returns the merged object. Non-admins only see components that
     * opted in via `{viewer_visible: true}` in their constructor — so
     * adding a new component is safe by default (it stays hidden from
     * viewers until the author explicitly opts in). Errors from individual
     * components are logged and omitted, never surfaced as `{error: ...}`
     * (which previously leaked DB error messages and stack fragments).
     */
    async #aggregate(
        kind: 'getstatus' | 'getconfig',
        fetchOne: (name: string) => Promise<Record<string, any> | undefined>,
        sender: Caller
    ) {
        // Only provider support aggregates non-viewer-visible components.
        const seeAll = identityAccess.canUsePlatformAdmin(sender);
        const out: Record<string, any> = {};
        for (const [name, comp] of Commander.getComponents().entries()) {
            if (comp === this) continue;
            if (!seeAll && !comp.viewerVisible) continue;
            // Skip device RPC components; their getstatus/getconfig needs a
            // shellyID and is not an aggregate-safe read.
            if (!comp.hasAggregateSafeRead(kind)) continue;
            try {
                // undefined = caller failed this component's own method
                // permission gate; omit it rather than leak its state.
                const value = await fetchOne(name);
                if (value && Object.keys(value).length) out[name] = value;
            } catch (err) {
                this.logger.warn(
                    'aggregate: %s failed — %s',
                    name,
                    err instanceof Error ? err.message : String(err)
                );
            }
        }
        return out;
    }

    protected override getDefaultConfig() {
        return {};
    }
}
