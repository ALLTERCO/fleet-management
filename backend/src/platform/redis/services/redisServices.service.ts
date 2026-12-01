// Composition root: selects Redis-backed or null adapters once at boot so
// consumers depend on the port, not on whether Redis is wired.

import {
    makeRedisDeviceIdentityFence,
    makeRedisDeviceIngest,
    makeRedisDeviceOwnership,
    makeRedisDeviceShadow,
    makeRedisDeviceTrustCache,
    makeRedisEventReplayCache,
    makeRedisIngressAudit,
    makeRedisKvStore,
    makeRedisLeadershipFactory,
    makeRedisRateLimiter,
    makeRedisReservation,
    redisBluetoothRouteCache,
    redisBluetoothTelemetryArbiter,
    redisBulkAcceptJobStorePort,
    redisConsoleLogSignals,
    redisDeviceGuiSessions,
    redisDeviceSignals,
    redisDeviceTrustSignals,
    redisEmSyncDownloads,
    redisExportOwnership,
    redisNodeRedEditorSessions,
    redisOrganizationDeletionStreams,
    redisOrgSignals,
    redisSessionSignals,
    redisUploadQuota,
    redisUploadSessions,
    redisUploadTickets,
    redisWaitingStorePort
} from '../ports.redis';
import {redisAdapterLog} from './ports/adapterLog.slot';
import {readyNullPorts} from './ports/nullPorts.slot';
import {RedisModulePortsSlot} from './ports/redisModulePorts.slot';
import {peekRedisServices, setRedisServices} from './ports/redisServices.slot';

import type {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import type {
    BluetoothRouteCachePort,
    BluetoothTelemetryArbiterPort,
    BulkAcceptJobStorePort,
    ConsoleLogSignalsPort,
    DeviceGuiSessionPort,
    DeviceIdentityFencePort,
    DeviceIngestPort,
    DeviceOwnershipPort,
    DeviceShadowPort,
    DeviceSignalsPort,
    DeviceTrustCachePort,
    DeviceTrustSignalsPort,
    EmSyncDownloadsPort,
    EventReplayCachePort,
    ExportOwnershipPort,
    IngressAuditPort,
    KvStorePort,
    LeadershipFactory,
    McpConfirmationClaimsPort,
    McpElicitationsPort,
    McpEventStreamsPort,
    McpRoutineModePort,
    McpStandingApprovalsPort,
    NodeRedEditorSessionPort,
    OrganizationDeletionStreamsPort,
    OrgSignalsPort,
    RateLimiterPort,
    RedisServices,
    ReservationPort,
    SessionSignalsPort,
    TripPath,
    UploadQuotaPort,
    UploadSessionPort,
    UploadTicketPort,
    WaitingStorePort
} from '../ports';

export type {RedisServices};

const nullSet = (): RedisServices => {
    const ports = readyNullPorts();
    return {
        orgSignals: ports.nullOrgSignals,
        organizationDeletionStreams: ports.nullOrganizationDeletionStreams,
        deviceSignals: ports.nullDeviceSignals,
        deviceTrustSignals: ports.nullDeviceTrustSignals,
        deviceTrustCache: ports.nullDeviceTrustCache,
        bluetoothRouteCache: ports.nullBluetoothRouteCache,
        bluetoothTelemetryArbiter: ports.nullBluetoothTelemetryArbiter,
        sessionSignals: ports.nullSessionSignals,
        consoleLogSignals: ports.nullConsoleLogSignals,
        deviceIngest: ports.nullDeviceIngest,
        deviceGuiSessions: ports.nullDeviceGuiSessions,
        eventReplayCache: ports.makeNullEventReplayCache<TripPath>(),
        leadership: ports.nullLeadershipFactory,
        rateLimiter: ports.nullRateLimiter,
        reservation: ports.nullReservation,
        deviceOwnership: ports.nullDeviceOwnership,
        deviceIdentityFence: ports.nullDeviceIdentityFence,
        deviceShadow: ports.nullDeviceShadow,
        ingressAudit: ports.nullIngressAudit,
        exportOwnership: ports.nullExportOwnership,
        uploadTickets: ports.nullUploadTickets,
        uploadSessions: ports.nullUploadSessions,
        uploadQuota: ports.nullUploadQuota,
        kv: ports.nullKv,
        waitingStore: ports.nullWaitingStore,
        bulkAcceptJobStore: ports.nullBulkAcceptJobStore,
        mcpEventStreams: ports.nullMcpEventStreams,
        mcpStandingApprovals: ports.nullMcpStandingApprovals,
        mcpRoutineMode: ports.nullMcpRoutineMode,
        mcpConfirmationClaims: ports.nullMcpConfirmationClaims,
        mcpElicitations: ports.nullMcpElicitations,
        nodeRedEditorSessions: ports.nullNodeRedEditorSessions,
        emSyncDownloads: ports.nullEmSyncDownloads
    };
};

// Built on first read, so the fallback set only has to exist when a port is first used.
function current(): RedisServices {
    const installed = peekRedisServices();
    if (installed) return installed;
    const fallback = nullSet();
    setRedisServices(fallback);
    return fallback;
}

// A module-owned Redis port when its module listed it; the in-process fallback port when Nest has not built that module.
function modulePort<K extends keyof RedisServices>(name: K): RedisServices[K] {
    return (
        RedisModulePortsSlot.peek()?.part<RedisServices[K]>(name) ??
        nullSet()[name]
    );
}

/** Install Redis-backed adapters; called once at boot. */
export function installRedisServices(recorder: ObservabilityRecorder): void {
    setRedisServices({
        orgSignals: redisOrgSignals,
        organizationDeletionStreams: redisOrganizationDeletionStreams,
        deviceSignals: redisDeviceSignals,
        deviceTrustSignals: redisDeviceTrustSignals,
        deviceTrustCache: makeRedisDeviceTrustCache(recorder),
        bluetoothRouteCache: redisBluetoothRouteCache,
        bluetoothTelemetryArbiter: redisBluetoothTelemetryArbiter,
        sessionSignals: redisSessionSignals,
        consoleLogSignals: redisConsoleLogSignals,
        deviceIngest: makeRedisDeviceIngest(redisAdapterLog().logger, recorder),
        deviceGuiSessions: redisDeviceGuiSessions,
        eventReplayCache: makeRedisEventReplayCache(recorder),
        leadership: makeRedisLeadershipFactory(recorder),
        rateLimiter: makeRedisRateLimiter(recorder),
        reservation: makeRedisReservation(recorder),
        deviceOwnership: makeRedisDeviceOwnership(
            redisAdapterLog().logger,
            recorder
        ),
        deviceIdentityFence: makeRedisDeviceIdentityFence(recorder),
        deviceShadow: makeRedisDeviceShadow(recorder),
        ingressAudit: makeRedisIngressAudit(recorder),
        exportOwnership: redisExportOwnership,
        uploadTickets: redisUploadTickets,
        uploadSessions: redisUploadSessions,
        uploadQuota: redisUploadQuota,
        kv: makeRedisKvStore(),
        waitingStore: redisWaitingStorePort,
        bulkAcceptJobStore: redisBulkAcceptJobStorePort,
        mcpEventStreams: modulePort('mcpEventStreams'),
        mcpStandingApprovals: modulePort('mcpStandingApprovals'),
        mcpRoutineMode: modulePort('mcpRoutineMode'),
        mcpConfirmationClaims: modulePort('mcpConfirmationClaims'),
        mcpElicitations: modulePort('mcpElicitations'),
        nodeRedEditorSessions: redisNodeRedEditorSessions,
        emSyncDownloads: redisEmSyncDownloads
    });
}

export function resetRedisServicesForTests(): void {
    setRedisServices(undefined);
}

export function setRedisServicesForTests(
    overrides: Partial<RedisServices>
): void {
    setRedisServices({...current(), ...overrides});
}

type PortMethods<P> = {
    [M in keyof P]: P[M] extends (...args: never[]) => unknown ? M : never;
}[keyof P];

type Words<S extends string> = S extends `${infer A} ${infer B}`
    ? A | Words<B>
    : S;

// The listed names are exactly the port's methods: one added to the port type, or a typo, fails to compile.
type EveryMethod<P, S extends string> = [
    Exclude<PortMethods<P>, Words<S>> | Exclude<Words<S>, PortMethods<P>>
] extends [never]
    ? S
    : never;

/** A port that forwards each listed call (space-separated) to the installed set's port of the same name. */
function forward<K extends keyof RedisServices, S extends string>(
    name: K,
    methods: EveryMethod<RedisServices[K], S>
): RedisServices[K] {
    const port: Record<string, unknown> = {};
    for (const method of methods.split(' ')) {
        port[method] = (...args: unknown[]) =>
            (
                current()[name] as unknown as Record<
                    string,
                    (...call: unknown[]) => unknown
                >
            )[method](...args);
    }
    return port as unknown as RedisServices[K];
}

export const orgSignals = forward('orgSignals', 'publish onAny');
export const deviceSignals = forward('deviceSignals', 'publish on');
export const deviceTrustSignals = forward('deviceTrustSignals', 'publish on');
export const deviceTrustCache = forward('deviceTrustCache', 'get set del');
export const bluetoothRouteCache = forward(
    'bluetoothRouteCache',
    'read readMany setIfCurrent setManyIfCurrent invalidateGateway invalidateOrg'
);
export const bluetoothTelemetryArbiter = forward(
    'bluetoothTelemetryArbiter',
    'acceptMany'
);
export const sessionSignals = forward('sessionSignals', 'publish on');
export const consoleLogSignals = forward('consoleLogSignals', 'publish on');
export const deviceIngest = forward('deviceIngest', 'appendFrame');
export const deviceGuiSessions = forward(
    'deviceGuiSessions',
    'create get isAttested markAttested delete publishRevoked onRevoked'
);
export const eventReplayCache = forward('eventReplayCache', 'get');
export const leadership = forward('leadership', 'create');
export const rateLimiter = forward('rateLimiter', 'consume consumeMany');
export const reservation = forward('reservation', 'reserve');
export const deviceOwnership = forward(
    'deviceOwnership',
    'claim heartbeatMany release owner'
);
export const deviceIdentityFence = forward(
    'deviceIdentityFence',
    'acquire release'
);
export const deviceShadow = forward('deviceShadow', 'write read drop');
export const ingressAudit = forward('ingressAudit', 'push drain size');
export const exportOwnership = forward('exportOwnership', 'set get delete');
export const uploadTickets = forward('uploadTickets', 'set consume');
export const uploadSessions = forward('uploadSessions', 'set get delete');
export const uploadQuota = forward('uploadQuota', 'acquire release extend');
export const kv = forward(
    'kv',
    'get set setIfAbsent compareAndSet compareAndDelete delete'
);
export const waitingStore = forward(
    'waitingStore',
    'upsert get restoreClaimed isPending heartbeat mergeStatus listByOrg countByOrg claim remove markRejected isRejected'
);
export const bulkAcceptJobStore = forward(
    'bulkAcceptJobStore',
    'set recordProgress get markCancel isCancelRequested'
);
export const mcpEventStreams = forward(
    'mcpEventStreams',
    'createSession getSession deleteSession subscribe unsubscribe listSubscriptions updateCursor appendFrame replay acquireReader renewReader ownsReader releaseReader available'
);
export const mcpStandingApprovals = forward(
    'mcpStandingApprovals',
    'grant get list revoke'
);
export const mcpRoutineMode = forward(
    'mcpRoutineMode',
    'get put remove noteDecline clearDeclines'
);
export const mcpConfirmationClaims = forward('mcpConfirmationClaims', 'claim');
export const mcpElicitations = forward(
    'mcpElicitations',
    'createSession getSession deleteSession registerWait takeWait deliver onDelivery'
);
export const nodeRedEditorSessions = forward(
    'nodeRedEditorSessions',
    'put get delete deleteForUser'
);
export const emSyncDownloads = forward('emSyncDownloads', 'set drop readAll');
export const organizationDeletionStreams = forward(
    'organizationDeletionStreams',
    'listReportFiles listTemporaryFirmwareArtifacts listUploadSessionIds installFence purge isFenced'
);
