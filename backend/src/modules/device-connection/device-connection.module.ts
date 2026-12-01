import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {OrganizationModule} from '@modules/organization/organization.module';
import {Module} from '@nestjs/common';
import {RedisModule} from '@platform/redis/redis.module';
import {SharedModule} from '@platform/shared/shared.module';
import {WebModule} from '@platform/web/web.module';

import * as deviceIngressRepository from './adapters/repositories/deviceIngress/deviceIngressRepository';
import {DeviceIngressRepository} from './adapters/repositories/deviceIngress/deviceIngressRepository';
import * as rotationJobRepository from './adapters/repositories/deviceIngress/rotationJobRepository';
import {DeviceSnapshot} from './adapters/repositories/deviceSnapshot/deviceSnapshot.repository';
import {DeviceConnectionCertificateRpc} from './api/rpc/deviceConnectionCertificate.rpc';
import {DeviceConnectionCredentialRpc} from './api/rpc/deviceConnectionCredential.rpc';
import {DeviceConnectionCertificateService} from './application/services/certificate/deviceConnectionCertificate.service';
import {CertificateExpiryMonitor} from './application/services/certificate/expiryMonitor';
import {readFmCaCertificatePem} from './application/services/certificate/fmCaSigner';
import {SlotLock} from './application/services/certificate/slotLock';
import {DiscoveryComponent} from './application/services/component/DiscoveryComponent';
import {DeviceIngressComponent} from './application/services/component/deviceIngressComponent';
import {
    WaitingRoomComponent,
    WaitingRoomComponentService
} from './application/services/component/waitingRoomComponent';
import {DeviceConnectionCredentialService} from './application/services/credential/deviceConnectionCredential.service';
import {CredentialDigestCrypto} from './application/services/credential/digestCrypto';
import {DeviceConnectionBulkAcceptNullPortsService} from './application/services/deviceConnectionBulkAcceptNullPorts.service';
import {DeviceConnectionFence} from './application/services/deviceConnectionFence';
import {DeviceConnectionGuiNullPortsService} from './application/services/deviceConnectionGuiNullPorts.service';
import {DeviceConnectionOwnershipNullPortsService} from './application/services/deviceConnectionOwnershipNullPorts.service';
import {DeviceConnectionTrustNullPortsService} from './application/services/deviceConnectionTrustNullPorts.service';
import {DeviceConnectionWaitingNullPortsService} from './application/services/deviceConnectionWaitingNullPorts.service';
import {DeviceIdentityRuntime} from './application/services/deviceIdentityRuntime';
import {DeviceIngressCleanup} from './application/services/deviceIngress/cleanup';
import {ConnectionRegistry} from './application/services/deviceIngress/connectionRegistry';
import {DeviceConnectionIngressAuditFlushService} from './application/services/deviceIngress/deviceConnectionIngressAuditFlush.service';
import {DeviceSeenFlusher} from './application/services/deviceIngress/deviceSeenFlusher';
import {DeviceSeenQueue} from './application/services/deviceIngress/deviceSeenQueue';
import {DeviceTrustCache} from './application/services/deviceIngress/deviceTrustCache';
import {GatheredDeviceData} from './application/services/deviceIngress/gatheredDeviceData';
import {IngressAuditBuffer} from './application/services/deviceIngress/ingressAuditBuffer';
import {IngressAuditStream} from './application/services/deviceIngress/ingressAuditStream';
import {IngressTrace} from './application/services/deviceIngress/ingressTrace';
import {ProbeConcurrency} from './application/services/deviceIngress/probeConcurrency';
import {RotationHandshakeHook} from './application/services/deviceIngress/rotationHandshakeHook';
import {DeviceIngressRotationRunner} from './application/services/deviceIngress/rotationRunner';
import {SessionProof} from './application/services/deviceIngress/sessionProof';
import {TokenCredentials} from './application/services/deviceIngress/tokenCredentials';
import {WaitingRoomSnapshotEnrichment} from './application/services/deviceIngress/waitingRoomSnapshotEnrichment';
import {AdmitDevice} from './application/services/discovery/admitDevice';
import {AutoAdmitFinalize} from './application/services/discovery/autoAdmitFinalize';
import {CrossReference} from './application/services/discovery/crossReference';
import {ProbeHost} from './application/services/discovery/probeHost';
import {ScanLan} from './application/services/discovery/scanLan';
import {Mdns} from './application/services/Mdns';
import {RetiredDevices} from './application/services/retiredDevices';
import {ShellyMessageHandler} from './application/services/ShellyMessageHandler';
import {WaitingRoom} from './application/services/WaitingRoom';
import {AcceptExternalIds} from './application/services/WaitingRoom/acceptExternalIds';
import {AccessRecheckWorker} from './application/services/WaitingRoom/accessRecheck';
import {BulkAcceptJob} from './application/services/WaitingRoom/bulkAcceptJob';
import {Unified} from './application/services/WaitingRoom/unified';
import {DeviceConnectionDeviceSocketRpcService} from './application/services/web/ws/handlers/deviceConnectionDeviceSocketRpc.service';
import {IpReconnectLimiterFactory} from './application/services/web/ws/handlers/deviceConnectionIpReconnectLimiterFactory.service';
import {DeviceConnectionShellyIngressLimitsService} from './application/services/web/ws/handlers/deviceConnectionShellyIngressLimits.service';
import {ShellyWebsocketHandlerFactory} from './application/services/web/ws/handlers/deviceConnectionShellyWebsocketHandlerFactory.service';
import {ShellyWebsocketHandlerService} from './application/services/web/ws/handlers/ShellyWebsocketHandler';
import {ShellyAdmissionFlow} from './application/services/web/ws/handlers/shellyAdmissionFlow';
import {ShellyIngressGate} from './application/services/web/ws/handlers/shellyIngressGate';
import {ShellyIngressRecorder} from './application/services/web/ws/handlers/shellyIngressRecorder';
import {DEVICE_INGRESS_DEPS} from './application/utils/deviceConnectionIngressComponent.util';
import {WaitingRoomProbeRegistry} from './application/utils/deviceIngress/waitingRoomProbeRegistry';
import {AccessChangeWatch} from './application/utils/WaitingRoom/accessChangeWatch';
import {CertificatePushWorker} from './application/workers/certificate/pushWorker';
import {CredentialPushWorker} from './application/workers/credential/pushWorker';
import {IngressAuditFlusher} from './application/workers/deviceIngress/deviceConnectionIngressAuditFlusher.worker';
import {DeviceIngressRotationWorker} from './application/workers/deviceIngress/rotationWorker';
import {DeviceConnectionCredentialsFacade} from './public/facade/deviceConnection.credentials.facade';
import {DeviceConnectionFacade} from './public/facade/deviceConnection.facade';
import {DeviceConnectionFenceFacade} from './public/facade/deviceConnection.fence.facade';
import {DeviceConnectionMdnsFacade} from './public/facade/deviceConnection.mdns.facade';
import {DeviceConnectionProbeFacade} from './public/facade/deviceConnection.probe.facade';
import {DeviceConnectionWaitingRoomFacade} from './public/facade/deviceConnection.waitingRoom.facade';

import type {DeviceIngressDeps} from './application/types/component/deviceConnectionDeviceIngressComponent.types';

export {
    CERTIFICATE_RPC,
    CREDENTIAL_RPC
} from './api/dto/deviceConnectionRpc.dto';
export {setDeviceConnectionDevices} from './application/services/ports/devices.slot';
export {setDeviceConnectionEmStatsWrite} from './application/services/ports/emStatsWrite.slot';
export {setDeviceConnectionEnergyCapture} from './application/services/ports/energyCapture.slot';
export {setDeviceConnectionEnergyLiveQueues} from './application/services/ports/energyLiveQueues.slot';
export {RetiredDevices} from './application/services/retiredDevices';
export {ShellyWebsocketHandlerFactory} from './application/services/web/ws/handlers/deviceConnectionShellyWebsocketHandlerFactory.service';
export {DeviceConnectionFacade} from './public/facade/deviceConnection.facade';
export {DeviceConnectionMdnsFacade} from './public/facade/deviceConnection.mdns.facade';
export {DeviceConnectionDevices} from './public/ports/deviceConnection.devices.port';
export {DeviceConnectionEmStatsWrite} from './public/ports/deviceConnection.emStatsWrite.port';
export {DeviceConnectionEnergyCapture} from './public/ports/deviceConnection.energyCapture.port';
export {DeviceConnectionEnergyLiveQueues} from './public/ports/deviceConnection.energyLiveQueues.port';

/** Device connection's door: provides and exports the facade class and the retired devices sets the facade, app's device infra and the retired devices adapter share; provides the ingress audit flush service and the worker that runs it, the token rotation runner and worker, the device seen flusher, the device ingress cleanup, the certificate expiry monitor, the certificate slot lock shared by the two push workers, the certificate push worker, the credential push worker and the access recheck worker; provides and exports the auto-admit finalize hooks app's boot step hands to the waiting room; provides and exports the Shelly websocket handler factory app's web start builds device handlers with; provides the device seen queue the factory's ingress gate fills and the seen flusher drains, the ingress gate limits with the per-IP reconnect limiter factory they use and the rotation handshake hook the factory hands to the gate, and the gathered device data, probe concurrency, waiting room snapshot enrichment and device socket rpc the factory hands to the handlers; provides the live connection registry and the session proofs (both exported: app's boot step and its events adapter take them), the ingress audit stream and buffer, the token credentials, the Shelly ingress gate and recorder, the Shelly handler service that builds the admission defaults, and the device ingress component with the collaborators it is built over. */
@Module({
    imports: [
        SharedModule,
        WebModule,
        RedisModule,
        IdentityAccessModule,
        OrganizationModule
    ],
    providers: [
        DevicesEventsFacade,
        DevicesReadsFacade,
        DevicesRegistryFacade,
        DevicesReportReadFacade,
        DeviceConnectionGuiNullPortsService,
        DeviceConnectionOwnershipNullPortsService,
        DeviceConnectionTrustNullPortsService,
        DeviceConnectionBulkAcceptNullPortsService,
        DeviceConnectionWaitingNullPortsService,
        DeviceConnectionFacade,
        DeviceConnectionFenceFacade,
        DeviceConnectionCredentialsFacade,
        DeviceConnectionMdnsFacade,
        DeviceConnectionWaitingRoomFacade,
        DeviceConnectionProbeFacade,
        RetiredDevices,
        DeviceConnectionFence,
        AccessChangeWatch,
        WaitingRoomProbeRegistry,
        IngressTrace,
        DeviceTrustCache,
        CrossReference,
        ProbeHost,
        ScanLan,
        AdmitDevice,
        Mdns,
        ShellyMessageHandler,
        DeviceIdentityRuntime,
        WaitingRoom,
        AcceptExternalIds,
        BulkAcceptJob,
        Unified,
        DeviceIngressRepository,
        DeviceSnapshot,
        ShellyAdmissionFlow,
        WaitingRoomComponentService,
        WaitingRoomComponent,
        DiscoveryComponent,
        DeviceConnectionIngressAuditFlushService,
        IngressAuditFlusher,
        DeviceIngressRotationRunner,
        DeviceIngressRotationWorker,
        DeviceSeenFlusher,
        DeviceIngressCleanup,
        CertificateExpiryMonitor,
        SlotLock,
        CertificatePushWorker,
        CredentialDigestCrypto,
        CredentialPushWorker,
        AccessRecheckWorker,
        AutoAdmitFinalize,
        DeviceSeenQueue,
        IpReconnectLimiterFactory,
        DeviceConnectionShellyIngressLimitsService,
        RotationHandshakeHook,
        GatheredDeviceData,
        ProbeConcurrency,
        WaitingRoomSnapshotEnrichment,
        DeviceConnectionDeviceSocketRpcService,
        ConnectionRegistry,
        SessionProof,
        IngressAuditStream,
        IngressAuditBuffer,
        TokenCredentials,
        ShellyIngressGate,
        ShellyIngressRecorder,
        ShellyWebsocketHandlerService,
        {
            provide: DEVICE_INGRESS_DEPS,
            useFactory: (
                certificates: DeviceConnectionCertificateService
            ): DeviceIngressDeps => ({
                repository: deviceIngressRepository,
                rotationJobs: rotationJobRepository,
                certificates,
                readUserCaPem: readFmCaCertificatePem
            }),
            inject: [DeviceConnectionCertificateService]
        },
        DeviceConnectionCertificateService,
        DeviceConnectionCertificateRpc,
        DeviceConnectionCredentialService,
        DeviceConnectionCredentialRpc,
        DeviceIngressComponent,
        ShellyWebsocketHandlerFactory
    ],
    exports: [
        CredentialDigestCrypto,
        DeviceConnectionFacade,
        DeviceConnectionFenceFacade,
        DeviceConnectionCredentialsFacade,
        DeviceConnectionMdnsFacade,
        DeviceConnectionWaitingRoomFacade,
        DeviceConnectionProbeFacade,
        RetiredDevices,
        DeviceConnectionFence,
        AccessChangeWatch,
        IngressTrace,
        DeviceTrustCache,
        Mdns,
        ShellyMessageHandler,
        DeviceIdentityRuntime,
        WaitingRoom,
        DeviceSnapshot,
        Unified,
        AutoAdmitFinalize,
        ConnectionRegistry,
        SessionProof,
        ShellyWebsocketHandlerFactory
    ]
})
export class DeviceConnectionModule {}
