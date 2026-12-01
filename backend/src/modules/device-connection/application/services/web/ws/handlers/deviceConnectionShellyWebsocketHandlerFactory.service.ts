import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {LoggerFactory} from '@platform/shared/services/logging/loggerFactory';
import {AbstractWebsocketHandlerService} from '@platform/web/services/ws/handlers/webAbstractWebsocketHandler.service';

import {
    approveOpenWaitingRoomForTrustedDevice,
    consumeEnrollmentTokenForWaitingRoom,
    countOpenWaitingRoom,
    deviceInIngressScope,
    ensureApprovedFleetDevice,
    findCertificateCredential,
    findDeviceOwnerOrganization,
    findEnrollmentBoundIdentity,
    findEnrollmentTokenOrg,
    findStoredDevice,
    findTokenCredential,
    markSetupSessionConnected
} from '../../../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {CONN_METRIC} from '../../../../types/deviceConnectionMetrics.types';
import {extractLeafSubject} from '../../../../utils/deviceConnectionParser.util';
import {WaitingRoomProbeRegistry} from '../../../../utils/deviceIngress/waitingRoomProbeRegistry';
import {certificateChainsToFmCa} from '../../../certificate/fmCaSigner';
import {ConnectionRegistry} from '../../../deviceIngress/connectionRegistry';
import {DeviceSeenQueue} from '../../../deviceIngress/deviceSeenQueue';
import {DeviceTrustCache} from '../../../deviceIngress/deviceTrustCache';
import {GatheredDeviceData} from '../../../deviceIngress/gatheredDeviceData';
import {evaluateHandshake} from '../../../deviceIngress/handshake';
import {IngressAuditBuffer} from '../../../deviceIngress/ingressAuditBuffer';
import {IngressTrace} from '../../../deviceIngress/ingressTrace';
import {ProbeConcurrency} from '../../../deviceIngress/probeConcurrency';
import {RotationHandshakeHook} from '../../../deviceIngress/rotationHandshakeHook';
import {SessionProof} from '../../../deviceIngress/sessionProof';
import {WaitingRoomSnapshotEnrichment} from '../../../deviceIngress/waitingRoomSnapshotEnrichment';
import {WaitingRoom} from '../../../WaitingRoom';
import {DeviceInitFailureTracker} from '../../../WaitingRoom/DeviceInitFailureTracker';
import {DeviceConnectionDeviceSocketRpcService} from './deviceConnectionDeviceSocketRpc.service';
import {DeviceConnectionShellyIngressLimitsService} from './deviceConnectionShellyIngressLimits.service';
import {
    createInitSlotRegistry,
    ShellyWebsocketHandler,
    ShellyWebsocketHandlerService
} from './ShellyWebsocketHandler';
import {ShellyAdmissionFlow} from './shellyAdmissionFlow';
import {
    consumeIngressRateLimit,
    deviceOrgBindingDeps,
    isPendingInWaitingStore,
    readShellyIngressGateConfig,
    ShellyIngressGate
} from './shellyIngressGate';
import {ShellyIngressRecorder} from './shellyIngressRecorder';

import type {CategoryLogger} from '@platform/shared/services/logging/logger';
import type {DeviceSeenRow} from '../../../../types/deviceIngress/deviceConnectionDeviceSeenQueue.types';
import type {
    ShellyIngressGateCallerDeps,
    ShellyIngressGateDeps
} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressGate.types';
import type {
    ShellyWebsocketHandlerDeps,
    ShellyWebsocketHandlerShared
} from './ShellyWebsocketHandler';

type InitSlots = ShellyWebsocketHandlerShared['initSlotRegistry'];

/** Init slot counters of the device socket handlers, as the observability panel shows them. */
type ShellyInitStats = ReturnType<InitSlots['stats']>;

/** Builds the device socket handlers over one shared init state; app's web start and shutdown use it. */
interface ShellyWebsocketHandlerBuilding {
    create(overrides?: ShellyWebsocketHandlerDeps): ShellyWebsocketHandler;
    getInitStats(): ShellyInitStats;
    recordInitOutcome(shellyID: string, durationMs: number): void;
    stop(): void;
}

/** Builds every handler and owns the state they share (init slots, failure tracker, gate) */
@Injectable()
export class ShellyWebsocketHandlerFactory
    implements ShellyWebsocketHandlerBuilding
{
    // Refuses devices whose last init failed or ran slow so they cannot fill init slots
    public readonly initFailures = new DeviceInitFailureTracker({
        maxKeys: tuning.device.initFailureTrackerMaxKeys,
        cooldownLadderMs: tuning.device.initFailureCooldownLadderMs,
        stableConnectionMs: tuning.device.initFailureStableMs
    });

    private readonly logger: CategoryLogger;
    private readonly initSlots: InitSlots;
    private readonly shared: ShellyWebsocketHandlerShared;
    private watchdog: NodeJS.Timeout | undefined;

    public constructor(
        loggers: LoggerFactory,
        private readonly limits: DeviceConnectionShellyIngressLimitsService,
        private readonly deviceSeenQueue: DeviceSeenQueue,
        private readonly rotationHook: RotationHandshakeHook,
        gatheredData: GatheredDeviceData,
        probeConcurrency: ProbeConcurrency,
        enrichment: WaitingRoomSnapshotEnrichment,
        deviceSocketRpc: DeviceConnectionDeviceSocketRpcService,
        private readonly registry: ConnectionRegistry,
        private readonly auditBuffer: IngressAuditBuffer,
        sessionProof: SessionProof,
        gateService: ShellyIngressGate,
        recorder: ShellyIngressRecorder,
        handlerService: ShellyWebsocketHandlerService,
        private readonly trustCache: DeviceTrustCache,
        private readonly ingressTrace: IngressTrace,
        waitingRoomProbes: WaitingRoomProbeRegistry,
        waitingRoom: WaitingRoom,
        admissionFlow: ShellyAdmissionFlow,
        websocketService: AbstractWebsocketHandlerService,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.logger = loggers.get('shelly-ws');
        this.initSlots = createInitSlotRegistry(this.logger);
        this.shared = {
            logger: this.logger,
            initSlotRegistry: this.initSlots,
            deviceInitFailureTracker: this.initFailures,
            gatheredData,
            probeConcurrency,
            enrichment,
            deviceSocketRpc,
            admission: this.buildAdmission(handlerService, gatheredData),
            gate: this.buildGateDeps(),
            gateService,
            recorder,
            sessionProof,
            auditBuffer,
            ingressTrace: this.ingressTrace,
            waitingRoomProbes,
            waitingRoom,
            admissionFlow,
            websocketService,
            recordInitOutcome: (shellyID, durationMs) =>
                this.recordInitOutcome(shellyID, durationMs)
        };
    }

    private buildAdmission(
        handlerService: ShellyWebsocketHandlerService,
        gatheredData: GatheredDeviceData
    ) {
        return handlerService.buildAdmissionDeps(this.logger, gatheredData);
    }

    /** A new handler over the shared state; overrides replace its default dependencies. */
    public create(
        overrides: ShellyWebsocketHandlerDeps = {}
    ): ShellyWebsocketHandler {
        this.startWatchdog();
        return new ShellyWebsocketHandler(this.shared, overrides);
    }

    public getInitStats(): ShellyInitStats {
        return this.initSlots.stats();
    }

    public recordInitOutcome(shellyID: string, durationMs: number): void {
        if (ShellyWebsocketHandlerFactory.isInitDurationSlow(durationMs)) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceInitsSlowSuccess
            );
        }
        this.initFailures.recordSuccess(shellyID);
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceInitsSucceeded
        );
    }

    /** Stops the init slot watchdog. */
    public stop(): void {
        clearInterval(this.watchdog);
        this.watchdog = undefined;
    }

    // The ingress gate's live dependencies, shared by every handler.
    private buildGateDeps(): ShellyIngressGateCallerDeps {
        return {
            ...this.credentialGateDeps(),
            ...this.deviceGateDeps(),
            ...this.connectionGateDeps(),
            config: readShellyIngressGateConfig,
            consumeRateLimit: consumeIngressRateLimit,
            limits: this.limits,
            settleRotationOnAcceptSafely: (input) =>
                this.rotationHook.settleRotationOnAcceptSafely(input)
        };
    }

    private credentialGateDeps() {
        return {
            evaluateHandshake,
            findTokenCredential: (
                input: Parameters<typeof findTokenCredential>[0]
            ) =>
                this.trustCache.findTokenCredentialCached(
                    input,
                    findTokenCredential
                ),
            findCertificateCredential: (
                input: Parameters<typeof findCertificateCredential>[0]
            ) =>
                this.trustCache.findCertificateCredentialCached(
                    input,
                    findCertificateCredential
                ),
            certificateChainsToFmCa,
            certificateSubject: extractLeafSubject,
            consumeEnrollmentTokenForWaitingRoom,
            findEnrollmentTokenOrg,
            findEnrollmentBoundIdentity
        } satisfies Partial<ShellyIngressGateDeps>;
    }

    private deviceGateDeps() {
        return {
            ...deviceOrgBindingDeps(this.devicesEvents),
            deviceInScope: deviceInIngressScope,
            storedDevice: findStoredDevice,
            deviceOwner: findDeviceOwnerOrganization,
            isPendingInWaitingRoom: isPendingInWaitingStore,
            recordDeviceSeen: (row: DeviceSeenRow) =>
                this.deviceSeenQueue.enqueue(row),
            markSetupSessionConnected,
            countOpenWaitingRoom,
            ensureApprovedFleetDevice,
            approveOpenWaitingRoomForTrustedDevice
        } satisfies Partial<ShellyIngressGateDeps>;
    }

    private connectionGateDeps() {
        const {registry, auditBuffer} = this;
        return {
            enqueueIngressConnection: (input) =>
                auditBuffer.enqueueIngressConnection(input),
            recordRejection: (input) =>
                auditBuffer.enqueueIngressRejection(input),
            registerConnection: (input) => registry.registerConnection(input),
            unregisterConnection: (connectionId) =>
                registry.unregisterConnection(connectionId),
            closeIdentityDeviceConnections: (
                identityId,
                reportedExternalId,
                reason
            ) =>
                registry.closeIdentityDeviceConnections(
                    identityId,
                    reportedExternalId,
                    reason
                ),
            countIdentityConnections: (identityId) =>
                registry.countIdentityConnections(identityId),
            countOrganizationConnections: (organizationId) =>
                registry.countOrganizationConnections(organizationId),
            countRemoteAddressConnections: (remoteAddressHash) =>
                registry.countRemoteAddressConnections(remoteAddressHash)
        } satisfies Partial<ShellyIngressGateDeps>;
    }

    // Reclaims hung inits so they free their slot; unref'd so it never keeps the process alive
    private startWatchdog(): void {
        if (this.watchdog) return;
        this.watchdog = setInterval(
            () => this.initSlots.sweep(),
            tuning.device.initSlotWatchdogIntervalMs
        );
        this.watchdog.unref();
    }

    // Slow success is a capacity signal, so it must never arm the per-device failure cooldown
    private static isInitDurationSlow(durationMs: number): boolean {
        return durationMs >= (tuning.rpc.initProbeTimeoutMs * 3) / 4;
    }
}
