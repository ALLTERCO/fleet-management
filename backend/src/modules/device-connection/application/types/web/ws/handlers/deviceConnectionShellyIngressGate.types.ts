import type {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import type {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import type {
    approveOpenWaitingRoomForTrustedDevice,
    consumeEnrollmentTokenForWaitingRoom,
    deviceInIngressScope,
    ensureApprovedFleetDevice,
    findCertificateCredential,
    findEnrollmentBoundIdentity,
    findEnrollmentTokenOrg,
    findStoredDevice,
    findTokenCredential,
    markSetupSessionConnected
} from '../../../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import type {certificateChainsToFmCa} from '../../../../services/certificate/fmCaSigner';
import type {ConnectionRegistry} from '../../../../services/deviceIngress/connectionRegistry';
import type {evaluateHandshake} from '../../../../services/deviceIngress/handshake';
import type {IngressAuditBuffer} from '../../../../services/deviceIngress/ingressAuditBuffer';
import type {IngressTrace} from '../../../../services/deviceIngress/ingressTrace';
import type {RotationHandshakeHook} from '../../../../services/deviceIngress/rotationHandshakeHook';
import type {DeviceConnectionShellyIngressLimitsService} from '../../../../services/web/ws/handlers/deviceConnectionShellyIngressLimits.service';
import type {extractLeafSubject} from '../../../../utils/deviceConnectionParser.util';
import type {DeviceSeenRow} from '../../../deviceIngress/deviceConnectionDeviceSeenQueue.types';

export interface ShellyIngressGateConfig {
    enabled: boolean;
    enforcementMode: 'record_only' | 'enforce_new' | 'enforce_all';
    waitingRoomEnabled: boolean;
    allowPlainWs: boolean;
    defaultOrganizationId: string;
    mtlsEnabled: boolean;
    maxPayloadBytes: number;
    maxConnectionsPerIdentity: number;
    maxConnectionsPerOrg: number;
    maxConnectionsPerIp: number;
    handshakesPerIpPerMinute: number;
    reconnectIpKeyMax: number;
    reconnectIpWindowMs: number;
    reconnectIpMaxPerWindow: number;
    reconnectIpBlockMs: number;
    handshakesPerOrgPerMinute: number;
    handshakesPerIdentityPerMinute: number;
    trustedCertFingerprintHeader: string;
    trustedCertPemHeader: string;
    trustedProxyCidrs: string[];
    safeDetailBytes: number;
    // Unseen device ids one credential may introduce per hour; unset = no limit.
    newDevicesPerCredentialPerHour?: number;
}

/** The deps a caller hands the gate; the gate adds the ingress trace itself. */
export type ShellyIngressGateCallerDeps = Omit<
    ShellyIngressGateDeps,
    'ingressStage' | 'recorder'
>;

export interface ShellyIngressGateDeps {
    config: () => ShellyIngressGateConfig;
    evaluateHandshake: typeof evaluateHandshake;
    findTokenCredential: typeof findTokenCredential;
    findCertificateCredential: typeof findCertificateCredential;
    certificateChainsToFmCa: typeof certificateChainsToFmCa;
    certificateSubject: typeof extractLeafSubject;
    deviceInScope: typeof deviceInIngressScope;
    consumeEnrollmentTokenForWaitingRoom: typeof consumeEnrollmentTokenForWaitingRoom;
    findEnrollmentTokenOrg: typeof findEnrollmentTokenOrg;
    findEnrollmentBoundIdentity: typeof findEnrollmentBoundIdentity;
    isPendingInWaitingRoom: (input: {
        organizationId: string;
        shellyID: string;
    }) => Promise<boolean>;
    approvedDeviceOrg: (reportedExternalId: string) => string | undefined;
    storedDevice: typeof findStoredDevice;
    // Database owner of an id, asked only when the process map has no entry.
    deviceOwner?: (reportedExternalId: string) => Promise<string | undefined>;
    publishDeviceOrgBinding: DevicesEventsFacade['publishDeviceOrgBinding'];
    // Write-behind: buffer the "seen" stamp, never touch the DB on connect.
    recordDeviceSeen: (row: DeviceSeenRow) => void;
    // The ingress trace stage line of a connection (a diagnostic, never a decision); the gate fills it.
    ingressStage: IngressTrace['ingressStage'];
    // The shared recorder of the gate, filled like the ingress trace; never a caller's.
    recorder: ObservabilityRecorder;
    markSetupSessionConnected: typeof markSetupSessionConnected;
    countOpenWaitingRoom: (input: {organizationId: string}) => Promise<number>;
    enqueueIngressConnection: IngressAuditBuffer['enqueueIngressConnection'];
    recordRejection: IngressAuditBuffer['enqueueIngressRejection'];
    registerConnection: ConnectionRegistry['registerConnection'];
    unregisterConnection: ConnectionRegistry['unregisterConnection'];
    closeIdentityDeviceConnections: ConnectionRegistry['closeIdentityDeviceConnections'];
    countIdentityConnections: ConnectionRegistry['countIdentityConnections'];
    countOrganizationConnections: ConnectionRegistry['countOrganizationConnections'];
    countRemoteAddressConnections: ConnectionRegistry['countRemoteAddressConnections'];
    ensureApprovedFleetDevice: typeof ensureApprovedFleetDevice;
    approveOpenWaitingRoomForTrustedDevice: typeof approveOpenWaitingRoomForTrustedDevice;
    consumeRateLimit: (
        key: string,
        capacity: number,
        windowSec?: number
    ) => Promise<boolean>;
    // Process-local cap reservations and the per-IP reconnect cap.
    limits: DeviceConnectionShellyIngressLimitsService;
    // Fire-and-forget: a rotation hook error must never block a device.
    settleRotationOnAcceptSafely: RotationHandshakeHook['settleRotationOnAcceptSafely'];
}
