// The device-connection classes the app boot resolves from the Nest context.

import {
    CERTIFICATE_RPC,
    CREDENTIAL_RPC
} from '../../modules/device-connection/device-connection.module';

export {DeviceSnapshot} from '../../modules/device-connection/adapters/repositories/deviceSnapshot/deviceSnapshot.repository';
export {CertificateExpiryMonitor} from '../../modules/device-connection/application/services/certificate/expiryMonitor';
export {WaitingRoomComponent} from '../../modules/device-connection/application/services/component/waitingRoomComponent';
export {DeviceIdentityRuntime} from '../../modules/device-connection/application/services/deviceIdentityRuntime';
export {DeviceIngressCleanup} from '../../modules/device-connection/application/services/deviceIngress/cleanup';
export {ConnectionRegistry} from '../../modules/device-connection/application/services/deviceIngress/connectionRegistry';
export {DeviceSeenFlusher} from '../../modules/device-connection/application/services/deviceIngress/deviceSeenFlusher';
export {DeviceTrustCache} from '../../modules/device-connection/application/services/deviceIngress/deviceTrustCache';
export {IngressAuditStream} from '../../modules/device-connection/application/services/deviceIngress/ingressAuditStream';
export {Mdns} from '../../modules/device-connection/application/services/Mdns';
export {ShellyMessageHandler} from '../../modules/device-connection/application/services/ShellyMessageHandler';
export {WaitingRoom} from '../../modules/device-connection/application/services/WaitingRoom';
export {AccessRecheckWorker} from '../../modules/device-connection/application/services/WaitingRoom/accessRecheck';
export {ShellyWebsocketHandlerFactory} from '../../modules/device-connection/application/services/web/ws/handlers/deviceConnectionShellyWebsocketHandlerFactory.service';
export {CertificatePushWorker} from '../../modules/device-connection/application/workers/certificate/pushWorker';
export {CredentialPushWorker} from '../../modules/device-connection/application/workers/credential/pushWorker';
export {IngressAuditFlusher} from '../../modules/device-connection/application/workers/deviceIngress/deviceConnectionIngressAuditFlusher.worker';
export {DeviceIngressRotationWorker} from '../../modules/device-connection/application/workers/deviceIngress/rotationWorker';

/** The RPC namespaces device-connection registers at their own place in the boot order. */
export const DEVICE_CONNECTION_RPC_NAMESPACES = {
    certificate: CERTIFICATE_RPC.namespace,
    credential: CREDENTIAL_RPC.namespace
} as const;
