import {Injectable} from '@nestjs/common';

import {
    type BluetoothRouteCachePort,
    type BluetoothTelemetryArbiterPort,
    type BulkAcceptJobStorePort,
    type ConsoleLogSignalsPort,
    type DeviceGuiSessionPort,
    type DeviceIdentityFencePort,
    type DeviceIngestPort,
    type DeviceOwnershipPort,
    type DeviceShadowPort,
    type DeviceSignalsPort,
    type DeviceTrustCachePort,
    type DeviceTrustSignalsPort,
    type EmSyncDownloadsPort,
    type EventReplayCachePort,
    type ExportOwnershipPort,
    type IngressAuditPort,
    type KvStorePort,
    type LeadershipFactory,
    type McpConfirmationClaimsPort,
    type McpElicitationsPort,
    type McpEventStreamsPort,
    type McpRoutineModePort,
    type McpStandingApprovalsPort,
    type NodeRedEditorSessionPort,
    type OrganizationDeletionStreamsPort,
    type OrgSignalsPort,
    type RateLimiterPort,
    type ReservationPort,
    type SessionSignalsPort,
    type UploadQuotaPort,
    type UploadSessionPort,
    type WaitingStorePort
} from '../ports';
import {setNullPorts} from './ports/nullPorts.slot';
import {NullPortParts} from './redisNullParts.service';

/** What NullPorts offers its takers. */
export interface NullPortsContract
    extends Pick<
        NullPorts,
        | 'adoptMissingParts'
        | 'nullOrgSignals'
        | 'nullDeviceSignals'
        | 'nullSessionSignals'
        | 'nullConsoleLogSignals'
        | 'nullMcpEventStreams'
        | 'nullMcpRoutineMode'
        | 'nullUploadQuota'
        | 'nullMcpStandingApprovals'
        | 'nullMcpConfirmationClaims'
        | 'nullMcpElicitations'
        | 'resetNullMcpConsentForTests'
        | 'nullDeviceTrustSignals'
        | 'nullDeviceTrustCache'
        | 'clearNullDeviceTrustCacheForTests'
        | 'nullBluetoothRouteCache'
        | 'nullBluetoothTelemetryArbiter'
        | 'clearNullBluetoothRouteCacheForTests'
        | 'clearNullBluetoothTelemetryArbiterForTests'
        | 'nullDeviceIngest'
        | 'nullIngressAudit'
        | 'makeNullEventReplayCache'
        | 'nullLeadershipFactory'
        | 'nullRateLimiter'
        | 'nullReservation'
        | 'nullDeviceIdentityFence'
        | 'nullDeviceOwnership'
        | 'nullExportOwnership'
        | 'nullUploadTickets'
        | 'nullUploadSessions'
        | 'nullDeviceGuiSessions'
        | 'NULL_EDITOR_SESSION_MAX'
        | 'nullNodeRedEditorSessions'
        | 'nullKv'
        | 'nullDeviceShadow'
        | 'nullWaitingStore'
        | 'sweepNullWaitingMapsForTests'
        | 'nullRejectedCooldownSizeForTests'
        | 'nullBulkAcceptJobStore'
        | 'resetNullBulkAcceptJobsForTests'
        | 'nullEmSyncDownloads'
        | 'nullOrganizationDeletionStreams'
    > {}

@Injectable()
export class NullPorts implements NullPortsContract {
    readonly nullOrgSignals: OrgSignalsPort = {
        publish: async () => {},
        onAny: async () => {}
    };

    readonly nullDeviceSignals: DeviceSignalsPort = {
        publish: async () => {},
        on: async () => {}
    };

    readonly nullSessionSignals: SessionSignalsPort = {
        publish: async () => {},
        on: async () => {}
    };

    // One process: the local appender already delivered every line.
    readonly nullConsoleLogSignals: ConsoleLogSignalsPort = {
        publish: async () => {},
        on: async () => {}
    };

    get nullMcpEventStreams(): McpEventStreamsPort {
        return this.parts.part<McpEventStreamsPort>('nullMcpEventStreams');
    }

    get nullMcpRoutineMode(): McpRoutineModePort {
        return this.parts.part<McpRoutineModePort>('nullMcpRoutineMode');
    }

    get nullMcpStandingApprovals(): McpStandingApprovalsPort {
        return this.parts.part<McpStandingApprovalsPort>(
            'nullMcpStandingApprovals'
        );
    }

    get nullMcpConfirmationClaims(): McpConfirmationClaimsPort {
        return this.parts.part<McpConfirmationClaimsPort>(
            'nullMcpConfirmationClaims'
        );
    }

    get nullMcpElicitations(): McpElicitationsPort {
        return this.parts.part<McpElicitationsPort>('nullMcpElicitations');
    }

    resetNullMcpConsentForTests(startedAtMs?: number): void {
        this.parts.part<(startedAtMs?: number) => void>(
            'resetNullMcpConsentForTests'
        )(startedAtMs);
    }

    sweepNullWaitingMapsForTests(now?: number): void {
        this.parts.part<(now?: number) => void>('sweepNullWaitingMapsForTests')(
            now
        );
    }

    nullRejectedCooldownSizeForTests(): number {
        return this.parts.part<() => number>(
            'nullRejectedCooldownSizeForTests'
        )();
    }

    resetNullBulkAcceptJobsForTests(): void {
        this.parts.part<() => void>('resetNullBulkAcceptJobsForTests')();
    }

    get nullWaitingStore(): WaitingStorePort {
        return this.parts.part<WaitingStorePort>('nullWaitingStore');
    }

    get nullBulkAcceptJobStore(): BulkAcceptJobStorePort {
        return this.parts.part<BulkAcceptJobStorePort>(
            'nullBulkAcceptJobStore'
        );
    }

    get nullDeviceTrustSignals(): DeviceTrustSignalsPort {
        return this.parts.part<DeviceTrustSignalsPort>(
            'nullDeviceTrustSignals'
        );
    }

    get nullDeviceTrustCache(): DeviceTrustCachePort {
        return this.parts.part<DeviceTrustCachePort>('nullDeviceTrustCache');
    }

    get nullDeviceIngest(): DeviceIngestPort {
        return this.parts.part<DeviceIngestPort>('nullDeviceIngest');
    }

    get nullIngressAudit(): IngressAuditPort {
        return this.parts.part<IngressAuditPort>('nullIngressAudit');
    }

    get nullDeviceShadow(): DeviceShadowPort {
        return this.parts.part<DeviceShadowPort>('nullDeviceShadow');
    }

    get nullDeviceIdentityFence(): DeviceIdentityFencePort {
        return this.parts.part<DeviceIdentityFencePort>(
            'nullDeviceIdentityFence'
        );
    }

    get nullDeviceOwnership(): DeviceOwnershipPort {
        return this.parts.part<DeviceOwnershipPort>('nullDeviceOwnership');
    }

    get nullDeviceGuiSessions(): DeviceGuiSessionPort {
        return this.parts.part<DeviceGuiSessionPort>('nullDeviceGuiSessions');
    }

    clearNullDeviceTrustCacheForTests(): void {
        this.parts.part<() => void>('clearNullDeviceTrustCacheForTests')();
    }

    get nullBluetoothRouteCache(): BluetoothRouteCachePort {
        return this.parts.part<BluetoothRouteCachePort>(
            'nullBluetoothRouteCache'
        );
    }

    get nullBluetoothTelemetryArbiter(): BluetoothTelemetryArbiterPort {
        return this.parts.part<BluetoothTelemetryArbiterPort>(
            'nullBluetoothTelemetryArbiter'
        );
    }

    get nullNodeRedEditorSessions(): NodeRedEditorSessionPort {
        return this.parts.part<NodeRedEditorSessionPort>(
            'nullNodeRedEditorSessions'
        );
    }

    get nullEmSyncDownloads(): EmSyncDownloadsPort {
        return this.parts.part<EmSyncDownloadsPort>('nullEmSyncDownloads');
    }

    get NULL_EDITOR_SESSION_MAX(): number {
        return this.parts.part<number>('NULL_EDITOR_SESSION_MAX');
    }

    clearNullBluetoothRouteCacheForTests(): void {
        this.parts.part<() => void>('clearNullBluetoothRouteCacheForTests')();
    }

    clearNullBluetoothTelemetryArbiterForTests(): void {
        this.parts.part<() => void>(
            'clearNullBluetoothTelemetryArbiterForTests'
        )();
    }

    get nullUploadQuota(): UploadQuotaPort {
        return this.parts.part<UploadQuotaPort>('nullUploadQuota');
    }

    get nullExportOwnership(): ExportOwnershipPort {
        return this.parts.part<ExportOwnershipPort>('nullExportOwnership');
    }

    get nullUploadTickets(): import('../ports').UploadTicketPort {
        return this.parts.part<import('../ports').UploadTicketPort>(
            'nullUploadTickets'
        );
    }

    get nullUploadSessions(): UploadSessionPort {
        return this.parts.part<UploadSessionPort>('nullUploadSessions');
    }

    get nullOrganizationDeletionStreams(): OrganizationDeletionStreamsPort {
        return this.parts.part<OrganizationDeletionStreamsPort>(
            'nullOrganizationDeletionStreams'
        );
    }

    get nullLeadershipFactory(): LeadershipFactory {
        return this.parts.part<LeadershipFactory>('nullLeadershipFactory');
    }

    get nullRateLimiter(): RateLimiterPort {
        return this.parts.part<RateLimiterPort>('nullRateLimiter');
    }

    get nullReservation(): ReservationPort {
        return this.parts.part<ReservationPort>('nullReservation');
    }

    get nullKv(): KvStorePort {
        return this.parts.part<KvStorePort>('nullKv');
    }

    makeNullEventReplayCache<T>(): EventReplayCachePort<T> {
        return this.parts.part<() => EventReplayCachePort<T>>(
            'makeNullEventReplayCache'
        )();
    }

    /** A replaced set keeps the earlier set's ports for the modules the new build leaves out. */
    adoptMissingParts(earlier: NullPorts | NullPortParts): void {
        this.parts.inheritMissing(
            earlier instanceof NullPorts ? earlier.parts : earlier
        );
    }

    constructor(private readonly parts: NullPortParts) {
        setNullPorts(this);
    }
}
