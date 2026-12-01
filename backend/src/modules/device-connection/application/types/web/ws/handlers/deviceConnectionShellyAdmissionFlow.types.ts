import type {AuditFacade} from '@modules/audit/public/facade/audit.facade';
import type {ConnectedShellyDevice} from '@modules/devices/public/types/devices.device.types';
import type {
    DeviceCollectorRegistry,
    DeviceDataBundle,
    ShellyDeviceBuilder
} from '@modules/devices/public/types/devices.ingress.types';
import type * as Observability from '@platform/observability/Observability';
import type {CategoryLogger} from '@platform/shared/services/logging/logger';
import type WebSocket from 'ws';
import type {SessionProof} from '../../../../services/deviceIngress/sessionProof';
import type {ShellyMessageHandler} from '../../../../services/ShellyMessageHandler';
import type {WebSocketTransport} from '../../../../services/transport/WebsocketTransport';
import type {DeviceRuntimeOwnershipLease} from '../../../deviceConnectionFence.types';

export interface AdmissionDeps {
    buildTransport: (ws: WebSocket) => InstanceType<typeof WebSocketTransport>;
    factory: Pick<ShellyDeviceBuilder, 'fromWebsocket'> &
        Partial<Pick<ShellyDeviceBuilder, 'assembleFromGathered'>>;
    // Data gathered while waiting, if any; absent means build over the socket
    takeGatheredData?: (
        shellyID: string,
        opts?: {signal?: AbortSignal}
    ) => Promise<DeviceDataBundle | undefined>;
    deviceCollector: DeviceCollectorRegistry;
    auditLogger: Pick<AuditFacade, 'log'>;
    observability: Pick<
        typeof Observability,
        'incrementCounter' | 'recordInitDuration' | 'recordInitFailure'
    >;
    statusSelectivePush: ShellyMessageHandler['statusSelectivePush'];
    logger: CategoryLogger;
    // proven: a credential-proven connect takes the device over at once.
    claimRuntimeOwnership: (
        shellyID: string,
        proven: boolean
    ) => Promise<DeviceRuntimeOwnershipLease | null>;
    bindRuntimeOwnership: (
        device: ConnectedShellyDevice,
        lease: DeviceRuntimeOwnershipLease
    ) => void;
    releaseRuntimeOwnership: (
        lease: DeviceRuntimeOwnershipLease
    ) => Promise<void>;
    sessionProof: {
        mayCommit: SessionProof['mayCommit'];
        noteSession: SessionProof['noteSession'];
    };
}
