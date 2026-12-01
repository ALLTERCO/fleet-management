import {isUtf8} from 'node:buffer';

import {log as logAudit} from '@modules/audit/public/audit.bridge';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    incrementApplicationEvent,
    incrementCounter,
    incrementLabeledCounter,
    recordInitDuration,
    recordInitFailure,
    setGauge
} from '@platform/observability/Observability';
import {
    keepWaitingEntryOnDisconnect,
    wakeupPeriodFromStatus
} from '@platform/redis/utils/redisWaitingTtl.util';
import {execInternal} from '@platform/rpc/services/Commander';
import {guardListener} from '@platform/shared/services/faultGuard';
import {
    runInLogScope,
    runInTenantScope
} from '@platform/shared/services/logScope';
import {parseDeviceFrame} from '@platform/shared/utils/escapeUnsafeText';
import {
    clientAddress,
    observedTransport
} from '@platform/web/services/webProxyTrust.service';
import AbstractWebsocketHandler from '@platform/web/services/ws/handlers/webAbstractWebsocketHandler.service';
import {
    acquireClusterInitSlot,
    releaseClusterSlot
} from '@platform/web/services/ws/handlers/webClusterInitSlot.service';
import {
    INIT_QUEUE_STALE_REASON,
    INIT_SLOT_RECLAIMED_REASON,
    InitSlotRegistry,
    type SlotHandle
} from '@platform/web/services/ws/handlers/webInitSlotRegistry.service';
import {
    type InitMessage,
    isInitMessage
} from '@platform/web/utils/ws/handlers/webShellyInitMessage.util';
import {
    CLOSE_DEVICE_INVALID_FRAME,
    CLOSE_DEVICE_INVALID_INIT,
    CLOSE_INVALID_PAYLOAD,
    CLOSE_TRY_AGAIN_LATER
} from '@platform/web/utils/ws/webCloseCodes.util';
import {deviceSocketDeflate} from '@platform/web/utils/ws/webPerMessageDeflate.util';

import {
    getDevice as getCollectedDevice,
    register as registerCollectedDevice
} from '../../../../../../devices/application/services/DeviceCollector';
import ShellyDeviceFactory from '../../../../../../devices/application/services/ShellyDeviceFactory';
import {CONN_METRIC} from '../../../../types/deviceConnectionMetrics.types';
import {SESSION_IN_USE} from '../../../../utils/deviceConnectionSessionProof.util';
import {hashRemoteAddress} from '../../../../utils/deviceConnectionShellyIngressRecorder.util';
import {closeReason} from '../../../../utils/deviceConnectionShellyWebsocketHandler.util';
import {DeviceIdentityRuntime} from '../../../deviceIdentityRuntime';
import {logDeviceIngressAudit} from '../../../deviceIngress/audit';
import {
    GatherAbandonedError,
    type GatheredDeviceData
} from '../../../deviceIngress/gatheredDeviceData';
import {IngressTrace} from '../../../deviceIngress/ingressTrace';
import {recordMessageRateLimited} from '../../../deviceIngress/metrics';
import {SessionProof} from '../../../deviceIngress/sessionProof';
import {ShellyMessageHandler} from '../../../ShellyMessageHandler';
import {WebSocketTransport} from '../../../transport/WebsocketTransport';
import {gatelessDeviceOrg} from '../../../WaitingRoom/defaultOrg';
import {
    dropPending,
    heartbeatPending,
    isRejected,
    recordPending,
    type WaitingAuthMethod
} from '../../../WaitingRoom/redisWaitingStore';
import {sanitizeStatus} from '../../../WaitingRoom/sanitize';
import {SessionContestedError} from './shellyAdmissionFlow';
import {type ShellyIngressRecorder} from './shellyIngressRecorder';

import type {IncomingMessage} from 'node:http';
import type {CategoryLogger} from '@platform/shared/services/logging/logger';
import type {AbstractWebsocketHandlerService} from '@platform/web/services/ws/handlers/webAbstractWebsocketHandler.service';
import type WebSocket from 'ws';
import type {TakeoverVerdict} from '../../../../types/deviceIngress/deviceConnectionSessionProof.types';
import type {WaitingRoomProbeRegistration} from '../../../../types/deviceIngress/deviceConnectionWaitingRoomProbeRegistry.types';
import type {PendingDevice} from '../../../../types/WaitingRoom/deviceConnectionRedisWaitingStore.types';
import type {AdmissionResult} from '../../../../types/WaitingRoom/deviceConnectionWaitingRoom.types';
import type {AdmissionIntent} from '../../../../types/WaitingRoom/types';
import type {AdmissionDeps} from '../../../../types/web/ws/handlers/deviceConnectionShellyAdmissionFlow.types';
import type {ShellyIngressGateCallerDeps} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressGate.types';
import type {WaitingRoomProbeRegistry} from '../../../../utils/deviceIngress/waitingRoomProbeRegistry';
import type {IngressAuditBuffer} from '../../../deviceIngress/ingressAuditBuffer';
import type {ProbeConcurrency} from '../../../deviceIngress/probeConcurrency';
import type {WaitingRoomSnapshotEnrichment} from '../../../deviceIngress/waitingRoomSnapshotEnrichment';
import type * as WaitingRoom from '../../../WaitingRoom';
import type {DeviceInitFailureTracker} from '../../../WaitingRoom/DeviceInitFailureTracker';
import type {DeviceConnectionDeviceSocketRpcService} from './deviceConnectionDeviceSocketRpc.service';
import type {ShellyAdmissionFlow} from './shellyAdmissionFlow';
import type {ShellyIngressGate} from './shellyIngressGate';

// What the server saw on this socket, for the durable ingress trail.
function socketTransport(session: {request: IncomingMessage}): 'ws' | 'wss' {
    return observedTransport(
        session.request,
        tuning.deviceIngress.trustedProxyCidrs
    );
}

// Thrown so auto-admit aborts DB intent consume + audit (WS already closed by caller).
class ApproveRejectedError extends Error {
    constructor(
        public readonly shellyID: string,
        public readonly reason: string
    ) {
        super(`approve rejected for ${shellyID}: ${reason}`);
        this.name = 'ApproveRejectedError';
    }
}

// Init concurrency limiter, lifecycle-tracked so the watchdog reclaims a hung init's slot
export function createInitSlotRegistry(
    logger: CategoryLogger
): InitSlotRegistry {
    return new InitSlotRegistry(
        {
            maxConcurrent: tuning.rpc.maxConcurrentInits,
            queueMax: tuning.device.initQueueMax,
            queueHighWaterPct: tuning.device.initQueueHighWaterPct,
            queueMaxWaitMs: tuning.device.initQueueMaxWaitMs,
            maxHoldMs: tuning.device.initSlotMaxHoldMs
        },
        {
            now: () => Date.now(),
            metrics: {
                incrementCounter: (name, delta) =>
                    incrementCounter(name, delta),
                incrementLabeledCounter: (name, labels) =>
                    incrementLabeledCounter(name, labels),
                setGauge: (name, value) => setGauge(name, value)
            },
            log: (message) => logger.error(message)
        }
    );
}

/** What ShellyWebsocketHandlerService offers its takers. */
interface ShellyWebsocketHandlerServiceContract
    extends Pick<ShellyWebsocketHandlerService, 'buildAdmissionDeps'> {}

@Injectable()
export class ShellyWebsocketHandlerService
    implements ShellyWebsocketHandlerServiceContract
{
    public constructor(
        private readonly sessionProof: SessionProof,
        private readonly identityRuntime: DeviceIdentityRuntime,
        private readonly messageHandler: ShellyMessageHandler
    ) {}

    // Default admission dependencies, built once by the factory and shared by every handler
    public buildAdmissionDeps(
        logger: CategoryLogger,
        gatheredData: GatheredDeviceData
    ): AdmissionDeps {
        return {
            buildTransport: (ws) => new WebSocketTransport(ws),
            factory: ShellyDeviceFactory,
            takeGatheredData: (shellyID, opts) =>
                gatheredData.takeGatheredData(shellyID, opts),
            deviceCollector: {
                register: registerCollectedDevice,
                getDevice: getCollectedDevice
            },
            auditLogger: {log: logAudit},
            observability: {
                incrementCounter,
                recordInitDuration,
                recordInitFailure
            },
            statusSelectivePush: (...args) =>
                this.messageHandler.statusSelectivePush(...args),
            claimRuntimeOwnership: (shellyID, proven) =>
                this.identityRuntime.claimDeviceRuntimeOwnership(shellyID, {
                    proven
                }),
            bindRuntimeOwnership: (device, lease) =>
                this.identityRuntime.bindDeviceRuntimeOwnership(device, lease),
            releaseRuntimeOwnership: (lease) =>
                this.identityRuntime.releaseDeviceRuntimeOwnership(lease),
            sessionProof: {
                mayCommit: (input) => this.sessionProof.mayCommit(input),
                noteSession: (shellyID, ws, proven) =>
                    this.sessionProof.noteSession(shellyID, ws, proven)
            },
            logger
        };
    }
}

interface AdmissionContext {
    session: SessionState;
    shellyID: string;
    message: InitMessage;
    handle: SlotHandle;
    openAdmission: boolean;
}

// On reclaim close the socket so the orphaned init's pending RPCs reject at once
export function closeSocketOnReclaim(
    ws: WebSocket,
    signal: AbortSignal
): () => void {
    const onReclaim = (): void => {
        if (ws.readyState === ws.OPEN) {
            ws.close(CLOSE_TRY_AGAIN_LATER, INIT_SLOT_RECLAIMED_REASON);
        }
    };
    signal.addEventListener('abort', onReclaim, {once: true});
    return () => signal.removeEventListener('abort', onReclaim);
}

interface SessionState {
    ws: WebSocket;
    request: IncomingMessage;
    // Per-connection: init hello done; not 'trusted' (past waiting room) nor 'seen before'
    identified: boolean;
    listener: (rawData: WebSocket.RawData) => void;
    ingressConnectionId: string | null;
    // The gate verified a token or certificate for this socket.
    credentialProven: boolean;
    takeoverVerdict?: TakeoverVerdict;
    ingressOrganizationId: string | null;
    // Registry slot of a socket admitted without a credential; released on close
    recognizedConnectionId: string | null;
    ingressWaitingRoomRecorded: boolean;
    ingressWaitingRoomProbe: WaitingRoomProbeRegistration | null;
    waitingStoreKey: {organizationId: string; shellyID: string} | null;
    // Sleeper wake interval (sec) if this device sleeps — keep its entry on close.
    waitingStoreWakeupSec: number | undefined;
    waitingStoreHeartbeat: (() => void) | null;
    admissionPromise: Promise<void> | null;
    // Built for the gather, reused at accept — one parser per socket.
    transport: WebSocketTransport | null;
    rateWindowStartedAt: number;
    rateWindowMessages: number;
    rateListener: (rawData: WebSocket.RawData) => void;
}

interface AdmissionRequest {
    session: SessionState;
    shellyID: string;
    initialStatus: unknown;
    callbacks: {
        onApprove: (intent?: AdmissionIntent) => Promise<void>;
        onDeny: () => void;
        onEvict: () => void;
        onQuarantine: () => void;
    };
    needsFullStatus: boolean;
}

// A failed gather costs a fresh probe at accept; log visibly so an org admin can see it
function reportGatherFailure(
    logger: CategoryLogger,
    ingressTrace: IngressTrace,
    shellyID: string,
    err: unknown
): void {
    if (err instanceof GatherAbandonedError && err.reason === 'deadline') {
        logger.warn(
            'Waiting Room gather for %s hit its %dms deadline',
            shellyID,
            err.deadlineMs ?? tuning.waitingRoom.gatherMaxMs
        );
    }
    ingressTrace.ingressStage(
        shellyID,
        'gather-failed',
        gatherFailureDetail(err)
    );
}

// One short trace string, never a stack: abandon reason, else RPC error code, else name
function gatherFailureDetail(err: unknown): string {
    if (err instanceof GatherAbandonedError) return err.reason;
    if (typeof err !== 'object' || err === null) return String(err);
    const code = 'code' in err ? err.code : undefined;
    if (typeof code === 'number' || typeof code === 'string') {
        return `code ${code}`;
    }
    return err instanceof Error ? err.name : 'unknown';
}

type InitFrame =
    | {kind: 'bad_utf8'}
    | {kind: 'unparseable'}
    | {kind: 'ok'; value: unknown; srcUnsafe: boolean};

// Escape here so NUL or lone surrogates can't fail a DB batch; non-UTF-8 bytes are refused
function parseInitMessage(rawData: WebSocket.RawData): InitFrame {
    const bytes = rawDataBuffer(rawData);
    if (!isUtf8(bytes)) return {kind: 'bad_utf8'};
    const frame = parseDeviceFrame(bytes.toString('utf-8'));
    if (!frame.ok) return {kind: 'unparseable'};
    if (frame.sanitized) {
        incrementApplicationEvent('device_frame_sanitized');
    }
    return {kind: 'ok', value: frame.value, srcUnsafe: frame.unsafeSrc};
}

function rawDataBuffer(rawData: WebSocket.RawData): Buffer {
    if (Buffer.isBuffer(rawData)) return rawData;
    if (Array.isArray(rawData)) return Buffer.concat(rawData);
    return Buffer.from(rawData);
}

function isWellFormedShellyFrame(message: unknown): message is {
    method: string;
    src: string;
    params?: unknown;
} {
    if (typeof message !== 'object' || message === null) return false;
    const frame = message as Record<string, unknown>;
    return typeof frame.method === 'string' && typeof frame.src === 'string';
}

// Skip replies to FM's discovery probe (own listener); a non-reserved id still closes
const FM_RPC_ID_MIN = 0x40000000;
const FM_RPC_ID_MAX = 0x7ffffffe;
function isRpcResponseFrame(message: unknown): boolean {
    if (typeof message !== 'object' || message === null) return false;
    const frame = message as Record<string, unknown>;
    return (
        typeof frame.id === 'number' &&
        frame.id >= FM_RPC_ID_MIN &&
        frame.id <= FM_RPC_ID_MAX &&
        typeof frame.method !== 'string' &&
        ('result' in frame || 'error' in frame)
    );
}

function admissionQueue(
    waitingRoom: WaitingRoom.WaitingRoom,
    request: AdmissionRequest
): Promise<AdmissionResult> {
    const input = {
        shellyID: request.shellyID,
        onApprove: request.callbacks.onApprove,
        onDeny: request.callbacks.onDeny,
        onEvict: request.callbacks.onEvict,
        onQuarantine: request.callbacks.onQuarantine,
        // The gate files the entry before this; the non-gate path uses the default organization
        organizationId:
            request.session.waitingStoreKey?.organizationId ??
            gatelessDeviceOrg()
    };
    return request.session.ingressWaitingRoomRecorded
        ? waitingRoom.queueDevice(input)
        : waitingRoom.admitOrQueueDevice(input);
}

export class ShellyWebsocketHandler extends AbstractWebsocketHandler {
    private static readonly UNSET_WS_CONFIG = JSON.stringify({
        id: 998,
        method: 'WS.SetConfig',
        params: {
            config: {
                server: '#',
                enable: false
            }
        }
    });

    private static readonly REBOOT_SHELLY = JSON.stringify({
        id: 999,
        method: 'Shelly.Reboot'
    });

    readonly #execInternal: typeof execInternal;
    readonly #admissionDeps: AdmissionDeps;
    readonly #evaluateIngressGate: ShellyIngressGate['evaluateShellyIngressGate'];

    constructor(
        private readonly shared: ShellyWebsocketHandlerShared,
        deps: ShellyWebsocketHandlerDeps = {}
    ) {
        super(shared.websocketService, {
            noServer: true,
            perMessageDeflate: deviceSocketDeflate(tuning.ws)
        });
        this.#execInternal = deps.execInternal ?? execInternal;
        this.#admissionDeps = deps.admission ?? shared.admission;
        this.#evaluateIngressGate =
            deps.evaluateIngressGate ??
            shared.gateService.evaluateShellyIngressGate.bind(
                shared.gateService
            );
    }

    protected override _handleWebsocket(
        ws: WebSocket,
        request: IncomingMessage
    ): void {
        const session: SessionState = {
            ws,
            request,
            identified: false,
            listener: () => {},
            ingressConnectionId: null,
            credentialProven: false,
            ingressOrganizationId: null,
            recognizedConnectionId: null,
            ingressWaitingRoomRecorded: false,
            ingressWaitingRoomProbe: null,
            waitingStoreKey: null,
            waitingStoreWakeupSec: undefined,
            waitingStoreHeartbeat: null,
            admissionPromise: null,
            transport: null,
            rateWindowStartedAt: Date.now(),
            rateWindowMessages: 0,
            rateListener: () => {}
        };
        session.rateListener = guardListener('shelly-rate', () =>
            this.#recordMessageRate(session)
        );
        ws.on('message', session.rateListener);
        session.listener = (rawData) => {
            void this.#onMessage(session, rawData).catch((err) =>
                runInTenantScope(session.ingressOrganizationId, () =>
                    this.#onMessageError(session, err)
                )
            );
        };
        ws.on('message', session.listener);
        ws.once('close', (code, reason) =>
            runInTenantScope(session.ingressOrganizationId, () =>
                this.#onSocketClose(session, code, reason)
            )
        );
    }

    #onMessageError(session: SessionState, err: unknown): void {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof ApproveRejectedError) {
            this.shared.logger.warn('Shelly admission rejected: %s', message);
            return;
        }
        this.shared.logger.error(
            'Unhandled Shelly websocket message error: %s',
            message
        );
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(CLOSE_TRY_AGAIN_LATER, 'message_handler_error');
        }
    }

    #recordMessageRate(session: SessionState): void {
        const now = Date.now();
        if (now - session.rateWindowStartedAt >= 60_000) {
            session.rateWindowStartedAt = now;
            session.rateWindowMessages = 0;
        }
        session.rateWindowMessages++;
        if (
            session.rateWindowMessages <=
            tuning.deviceIngress.maxMessagesPerMinute
        ) {
            return;
        }
        const reason = 'message_rate_limited';
        recordMessageRateLimited(this.recorder);
        void this.#markRateLimitedConnection(session, reason);
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(1008, reason);
        }
    }

    async #markRateLimitedConnection(
        session: SessionState,
        reason: string
    ): Promise<void> {
        if (!session.ingressConnectionId || !session.ingressOrganizationId) {
            return;
        }
        const organizationId = session.ingressOrganizationId;
        const connectionId = session.ingressConnectionId;
        await runInTenantScope(organizationId, async () => {
            try {
                await this.shared.auditBuffer.enqueueIngressDisconnect({
                    organizationId,
                    id: connectionId,
                    reason
                });
            } catch (err) {
                this.shared.logger.warn(
                    'failed to mark ingress connection rate-limited',
                    {
                        err
                    }
                );
            }
        });
    }

    async #onMessage(
        session: SessionState,
        rawData: WebSocket.RawData
    ): Promise<void> {
        // Once identified, the device's RPC handler owns subsequent frames.
        if (session.identified) return;

        const frame = parseInitMessage(rawData);
        if (frame.kind === 'bad_utf8') {
            this.shared.logger.warn('Non UTF-8 message on /shelly');
            session.ws.close(CLOSE_INVALID_PAYLOAD, 'invalid_utf8');
            return;
        }
        if (frame.kind === 'unparseable') {
            this.shared.logger.warn('Cannot parse message on /shelly');
            session.ws.close(CLOSE_DEVICE_INVALID_INIT);
            return;
        }
        const parsed = frame.value;
        if (!isWellFormedShellyFrame(parsed)) {
            if (isRpcResponseFrame(parsed)) return;
            this.shared.logger.warn(
                'bad message on /shelly msg:[%s]',
                JSON.stringify(parsed)
            );
            session.ws.close(CLOSE_DEVICE_INVALID_FRAME);
            return;
        }

        this.recorder.recordWsMessage(`device:${parsed.method}`);
        if (!isInitMessage(parsed)) return;

        await this.#handleInitMessage(
            session,
            parsed,
            rawDataBuffer(rawData),
            frame.srcUnsafe
        );
    }

    async #handleInitMessage(
        session: SessionState,
        message: InitMessage,
        rawData: Buffer,
        srcUnsafe: boolean
    ): Promise<void> {
        if (session.admissionPromise) {
            await session.admissionPromise;
            return;
        }
        // Shelly can send NotifyStatus and NotifyFullStatus together.
        session.admissionPromise = this.#admitInitFrame(
            session,
            message,
            rawData,
            srcUnsafe
        );
        await session.admissionPromise;
    }

    async #admitInitFrame(
        session: SessionState,
        parsed: InitMessage,
        rawData: Buffer,
        srcUnsafe: boolean
    ): Promise<void> {
        // First init frame — the device has identified itself. Start its trace.
        this.shared.ingressTrace.ingressConnect(parsed.src);
        const ingress = await this.#evaluateIngress(
            session,
            parsed,
            rawData,
            srcUnsafe
        );
        if (ingress === 'rejected') return;

        session.identified = true;
        await runInLogScope(this.#admittedScope(session, parsed.src), () =>
            this.#admitDevice(session, parsed)
        );
    }

    // Only a verified credential names the tenant; a self-claimed id is not trusted
    #admittedScope(session: SessionState, shellyID: string) {
        return session.ingressOrganizationId
            ? {tenantId: session.ingressOrganizationId, deviceId: shellyID}
            : null;
    }

    #onSocketClose(session: SessionState, code: number, reason: Buffer): void {
        session.ws.removeListener('message', session.rateListener);
        if (session.ingressWaitingRoomProbe) {
            this.shared.waitingRoomProbes.unregisterWaitingRoomProbe(
                session.ingressWaitingRoomProbe
            );
        }
        this.#dropWaitingStoreEntry(session);
        if (session.recognizedConnectionId) {
            this.shared.gateService.unregisterShellyIngressConnection(
                session.recognizedConnectionId,
                this.shared.gate
            );
            session.recognizedConnectionId = null;
        }
        if (!session.ingressConnectionId) return;
        void this.#markIngressSocketClosed(session, code, reason);
        this.shared.gateService.unregisterShellyIngressConnection(
            session.ingressConnectionId,
            this.shared.gate
        );
    }

    #dropWaitingStoreEntry(session: SessionState): void {
        if (session.waitingStoreHeartbeat) {
            session.ws.removeListener('pong', session.waitingStoreHeartbeat);
            session.waitingStoreHeartbeat = null;
        }
        const key = session.waitingStoreKey;
        if (!key) return;
        session.waitingStoreKey = null;
        // Socket gone — free the trace clock; a reconnect starts a fresh one.
        this.shared.ingressTrace.ingressClosed(key.shellyID);
        // Free pre-warmed discovery when a device leaves unaccepted
        this.shared.gatheredData.dropGatheredData(key.shellyID);
        // Keep a sleeper's entry across its sleep (extended TTL evicts); drop always-on at once
        if (keepWaitingEntryOnDisconnect(session.waitingStoreWakeupSec)) return;
        void dropPending(key.organizationId, key.shellyID).catch((err) =>
            this.shared.logger.warn(
                'Waiting store drop failed for %s',
                key.shellyID,
                {err}
            )
        );
    }

    async #markIngressSocketClosed(
        session: SessionState,
        code: number,
        reason: Buffer
    ): Promise<void> {
        if (!session.ingressConnectionId || !session.ingressOrganizationId) {
            return;
        }
        const organizationId = session.ingressOrganizationId;
        const connectionId = session.ingressConnectionId;
        await runInTenantScope(organizationId, async () => {
            try {
                await this.shared.auditBuffer.enqueueIngressDisconnect({
                    organizationId,
                    id: connectionId,
                    reason: closeReason(code, reason)
                });
            } catch (err) {
                this.shared.logger.warn(
                    'failed to mark ingress connection closed',
                    {err}
                );
            }
        });
    }

    async #evaluateIngress(
        session: SessionState,
        message: InitMessage,
        rawData: Buffer,
        srcUnsafe: boolean
    ): Promise<'continue' | 'rejected'> {
        const {ingressTrace} = this.shared;
        const decision = await this.#evaluateIngressGate(
            {
                request: session.request,
                rawData,
                reportedExternalId: message.src,
                srcUnsafe,
                closeConnection: (reason) => {
                    if (session.ws.readyState === session.ws.OPEN) {
                        session.ws.close(1008, reason);
                    }
                }
            },
            this.shared.gate
        );
        if (decision.action === 'trusted') {
            session.ingressConnectionId = decision.connectionId;
            session.credentialProven = true;
            session.ingressOrganizationId = decision.context.organizationId;
            runInLogScope(this.#admittedScope(session, message.src), () =>
                ingressTrace.ingressStage(message.src, 'handshake:trusted')
            );
            return 'continue';
        }
        if (decision.action === 'waiting_room') {
            if (await this.#inRejectCooldown(session, decision, message.src)) {
                ingressTrace.ingressDropped(message.src, 'reject_cooldown');
                this.#closeRejected(session, 'reject_cooldown');
                return 'rejected';
            }
            const recorded = await this.#recordWaitingStoreEntry(
                session,
                decision,
                message.src
            );
            if (!recorded) {
                ingressTrace.ingressDropped(message.src, 'waiting_room_full');
                this.#closeRejected(session, 'waiting_room_full');
                return 'rejected';
            }
            session.ingressWaitingRoomRecorded = true;
            ingressTrace.ingressStage(message.src, 'waiting-room');
            this.#beginWaitingRoomProbe(session, decision, message.src);
            return 'continue';
        }
        if (decision.action === 'record_only') {
            session.credentialProven = decision.credentialProven === true;
            // This path skips the gate, so it pays the same per-IP handshake budget cluster-wide
            if (!(await legacyIpHandshakeAllowed(session.request))) {
                this.recorder.incrementCounter(
                    CONN_METRIC.shellyLegacyIpHandshakeLimited
                );
                ingressTrace.ingressDropped(message.src, 'rate_limit_exceeded');
                this.#closeRejected(session, 'rate_limit_exceeded');
                return 'rejected';
            }
            // Pre-gate admit has no handshake or waiting room, so mark it here
            ingressTrace.ingressStage(message.src, 'handshake:record_only');
            return 'continue';
        }

        ingressTrace.ingressStage(
            message.src,
            'handshake:rejected',
            decision.reasonCode
        );
        this.#closeRejected(session, decision.reasonCode);
        return 'rejected';
    }

    async #inRejectCooldown(
        session: SessionState,
        decision: {organizationId: string | null},
        shellyID: string
    ): Promise<boolean> {
        const {organizationId} = decision;
        if (!organizationId) return false;
        try {
            return await isRejected(
                organizationId,
                shellyID,
                hashRemoteAddress(
                    clientAddress(
                        session.request,
                        tuning.deviceIngress.trustedProxyCidrs
                    )
                ) ?? 'noip'
            );
        } catch (err) {
            this.shared.logger.warn(
                'Reject-cooldown check failed for %s',
                shellyID,
                {err}
            );
            return false;
        }
    }

    // Cooldown keyed by the configured default org on this path
    async #legacyInRejectCooldown(
        session: SessionState,
        shellyID: string
    ): Promise<boolean> {
        const organizationId = gatelessDeviceOrg() ?? '';
        return this.#inRejectCooldown(session, {organizationId}, shellyID);
    }

    #closeRejected(session: SessionState, reason: string): void {
        session.ws.removeListener('message', session.listener);
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(1008, reason);
        }
    }

    // Register operator handle (cleared in #onSocketClose), take the card's initial snapshot
    #beginWaitingRoomProbe(
        session: SessionState,
        decision: {organizationId: string | null},
        reportedExternalId: string
    ): void {
        const {organizationId} = decision;
        if (!organizationId) return;
        const registration: WaitingRoomProbeRegistration = {
            organizationId,
            reportedExternalId,
            probe: {
                sendRpc: (method) =>
                    this.shared.deviceSocketRpc.sendRpcOverDeviceSocket(
                        session.ws,
                        {
                            method,
                            label: reportedExternalId,
                            timeoutMs: tuning.waitingRoom.enrichTimeoutMs
                        }
                    )
            }
        };
        this.shared.waitingRoomProbes.registerWaitingRoomProbe(registration);
        session.ingressWaitingRoomProbe = registration;
        // Bounded so a mass arrival can't fan out into unbounded parallel probes.
        void this.shared.probeConcurrency
            .runBoundedProbe(async () => {
                await this.shared.enrichment.enrichOpenWaitingRoomSnapshot({
                    organizationId,
                    reportedExternalId,
                    probe: registration.probe
                });
            })
            .catch((err) => {
                this.shared.logger.warn(
                    'Waiting Room ingress enrichment failed for %s',
                    reportedExternalId,
                    {err}
                );
            });
        // Pre-warm full discovery in the background for a faster accept.
        this.#beginDeviceGather(session, reportedExternalId);
    }

    // One transport per connection (reused at accept); own budget; best-effort.
    #beginDeviceGather(session: SessionState, shellyID: string): void {
        if (session.transport === null) {
            session.transport = new WebSocketTransport(session.ws);
        }
        const transport = session.transport;
        const startedAt = Date.now();
        const {gatheredData, probeConcurrency} = this.shared;
        void probeConcurrency
            .runBoundedGather(async () => {
                const bundle = await gatheredData.gatherDeviceDataOnce(
                    shellyID,
                    (signal) =>
                        ShellyDeviceFactory.gatherDeviceData(transport, signal)
                );
                this.shared.ingressTrace.ingressStage(
                    shellyID,
                    'gather-done',
                    `${Date.now() - startedAt}ms gather, ${bundle.componentPages ?? 0} pages`
                );
            })
            .catch((err) =>
                reportGatherFailure(
                    this.shared.logger,
                    this.shared.ingressTrace,
                    shellyID,
                    err
                )
            );
    }

    // Returns false when the org is at its size cap (the entry was refused).
    async #recordWaitingStoreEntry(
        session: SessionState,
        decision: {
            organizationId: string | null;
            authMethod: WaitingAuthMethod;
            status: Record<string, unknown>;
        },
        shellyID: string
    ): Promise<boolean> {
        const {organizationId} = decision;
        if (!organizationId) return true;
        return this.#trackWaitingStoreEntry(session, {
            shellyID,
            organizationId,
            authMethod: decision.authMethod,
            status: 'queued',
            jdoc: decision.status
        });
    }

    async #trackWaitingStoreEntry(
        session: SessionState,
        entry: PendingDevice
    ): Promise<boolean> {
        const recorded = await recordPending(entry);
        if (!recorded) return false;
        session.waitingStoreKey = {
            organizationId: entry.organizationId,
            shellyID: entry.shellyID
        };
        session.waitingStoreWakeupSec = wakeupPeriodFromStatus(entry.jdoc);
        session.waitingStoreHeartbeat = () => {
            void heartbeatPending(entry.organizationId, entry.shellyID).catch(
                (err) =>
                    this.shared.logger.warn(
                        'Waiting store heartbeat failed for %s',
                        entry.shellyID,
                        {err}
                    )
            );
        };
        session.ws.on('pong', session.waitingStoreHeartbeat);
        return true;
    }

    // No gate identity here: authMethod is none and the org is the configured default
    async #recordLegacyWaitingStoreEntry(
        request: AdmissionRequest
    ): Promise<void> {
        const organizationId = gatelessDeviceOrg();
        if (!organizationId) {
            // No org means no operator can see this device; say so instead of dropping silently
            this.shared.logger.warn(
                'Waiting Room cannot list device %s: FM_DEVICE_INGRESS_DEFAULT_ORGANIZATION_ID is empty',
                request.shellyID
            );
            return;
        }
        try {
            await this.#trackWaitingStoreEntry(request.session, {
                shellyID: request.shellyID,
                organizationId,
                authMethod: 'none',
                status: 'queued',
                jdoc: sanitizeStatus(request.initialStatus)
            });
        } catch (err) {
            this.shared.logger.warn(
                'Waiting store record failed for %s',
                request.shellyID,
                {err}
            );
        }
    }

    async #admitDevice(
        session: SessionState,
        message: InitMessage
    ): Promise<void> {
        const shellyID = message.src;
        const initialStatus =
            message.method === 'NotifyFullStatus' ? message.params : null;

        const callbacks = {
            onApprove: (intent?: AdmissionIntent) =>
                this.#onApprove(session, shellyID, message, intent),
            onDeny: () => this.#onDeny(session, shellyID),
            onEvict: () => this.#onEvict(session, shellyID),
            onQuarantine: () => this.#onQuarantine(session, shellyID)
        };

        if (session.ingressConnectionId) {
            await this.#onApprove(session, shellyID, message, {
                organization_id: session.ingressOrganizationId ?? '',
                group_id: null
            });
            return;
        }
        // Register pendingDevices so accept admits the live socket.
        if (session.ingressWaitingRoomRecorded) {
            this.#requestAdmission({
                session,
                shellyID,
                initialStatus,
                callbacks,
                needsFullStatus: initialStatus === null
            });
            return;
        }

        if (await this.#legacyInRejectCooldown(session, shellyID)) {
            this.shared.ingressTrace.ingressDropped(
                shellyID,
                'reject_cooldown'
            );
            this.#closeRejected(session, 'reject_cooldown');
            return;
        }

        const config = await this.#loadWaitingRoomConfig(shellyID);
        if (config === null) {
            // Fail closed if WaitingRoom config is unreadable: close 1013 so device retries
            this.shared.logger.warn(
                'WaitingRoom config unavailable — refusing %s for retry',
                shellyID
            );
            this.shared.ingressTrace.ingressDropped(
                shellyID,
                'waiting_room_config_unavailable'
            );
            session.ws.close(
                CLOSE_TRY_AGAIN_LATER,
                'waiting_room_config_unavailable'
            );
            return;
        }
        if (
            !session.ingressWaitingRoomRecorded &&
            typeof config.enable === 'boolean' &&
            !config.enable
        ) {
            // Waiting Room off: no decision, so no ALLOWED row is required.
            void this.#onApprove(session, shellyID, message, undefined, {
                openAdmission: true
            }).catch((err) =>
                this.shared.logger.error('onApprove failed for %s', shellyID, {
                    err
                })
            );
            return;
        }

        // GetStatus only after a NotifyStatus init (Wall Display); NotifyFullStatus is complete
        const needsFullStatus = initialStatus === null;
        this.#requestAdmission({
            session,
            shellyID,
            initialStatus,
            callbacks,
            needsFullStatus
        });
    }

    async #loadWaitingRoomConfig(
        shellyID: string
    ): Promise<Record<string, unknown> | null> {
        try {
            return await this.#execInternal('WaitingRoom.GetConfig');
        } catch (err) {
            // null → caller fails-closed (refuse upgrade with 1013 retry).
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomConfigErrors);
            this.shared.logger.error(
                'WaitingRoom.GetConfig failed for %s',
                shellyID,
                {
                    err
                }
            );
            return null;
        }
    }

    #requestAdmission(request: AdmissionRequest): void {
        admissionQueue(this.shared.waitingRoom, request)
            .then(async (admission) => {
                if (admission.status === 'rate_limited') {
                    this.shared.logger.warn(
                        'Closing throttled Waiting Room socket for %s retryAfterMs=%d',
                        request.shellyID,
                        admission.retryAfterMs
                    );
                    void recordIngressRejectedSafe(this.shared, {
                        shellyID: request.shellyID,
                        transport: socketTransport(request.session),
                        reasonCode: 'rate_limit_exceeded',
                        detail: {retryAfterMs: admission.retryAfterMs}
                    });
                    request.session.ws.close(
                        CLOSE_TRY_AGAIN_LATER,
                        'waiting_room_reconnect_limited'
                    );
                    return;
                }
                if (
                    admission.status !== 'queued' ||
                    request.session.ws.readyState !== request.session.ws.OPEN
                )
                    return;
                request.session.ws.once('close', () => {
                    this.shared.waitingRoom.dropPendingDevice(request.shellyID);
                });
                // Ingress already recorded and enriched on the gate path; this path does both
                if (request.session.ingressWaitingRoomRecorded) return;
                void recordQueuedSafe(this.shared, {
                    shellyID: request.shellyID,
                    transport: socketTransport(request.session),
                    detail: {needsFullStatus: request.needsFullStatus}
                });
                // Await the record before enriching so the probe's merge lands on a present entry
                await this.#recordLegacyWaitingStoreEntry(request);
                this.#beginWaitingRoomProbe(
                    request.session,
                    {organizationId: gatelessDeviceOrg()},
                    request.shellyID
                );
                return;
            })
            .catch((err) => {
                this.shared.logger.warn(
                    'Waiting Room enrichment failed for %s',
                    request.shellyID,
                    {err}
                );
            });
    }

    async #onApprove(
        session: SessionState,
        shellyID: string,
        message: InitMessage,
        intent?: AdmissionIntent,
        options: {openAdmission: boolean} = {openAdmission: false}
    ): Promise<void> {
        try {
            this.#refuseIfClosed(session, shellyID);
            this.#refuseIfInCooldown(session, shellyID);
            this.#takeRecognizedSlot(session, shellyID, intent);
            // Before the init slot, so stale incumbents never hold slots while they are pinged.
            const verdict = await this.shared.sessionProof.decideTakeover({
                shellyID,
                newcomer: session.ws,
                proven: session.credentialProven
            });
            if (verdict.action === 'refuse') {
                await this.#refuseContested(session, shellyID, intent);
                return;
            }
            session.takeoverVerdict = verdict;
            const handle = await this.#waitForLocalSlot(session, shellyID);
            // Slot in hand — time up to here is init-queue wait, not build work.
            this.shared.ingressTrace.ingressStage(shellyID, 'slot-acquired');
            const detachReclaim = closeSocketOnReclaim(
                session.ws,
                handle.signal
            );
            try {
                await this.#runAdmittedRegistration({
                    session,
                    shellyID,
                    message,
                    handle,
                    openAdmission: options.openAdmission
                });
                if (!session.ingressConnectionId) {
                    void recordIngressAcceptedSafe(this.shared, {
                        shellyID,
                        transport: socketTransport(session),
                        intent
                    });
                }
            } finally {
                detachReclaim();
                this.shared.initSlotRegistry.release(handle);
            }
        } catch (err) {
            if (err instanceof SessionContestedError) {
                await this.#refuseContested(session, shellyID, intent);
                return;
            }
            // Dropped before going live by the queue, cooldown, or a closed socket
            const reasonCode = reasonCodeForApproveError(err);
            this.shared.ingressTrace.ingressDropped(shellyID, reasonCode);
            void recordIngressRejectedSafe(this.shared, {
                shellyID,
                transport: socketTransport(session),
                intent,
                reasonCode,
                detail: err instanceof Error ? err.message : String(err)
            });
            throw err;
        }
    }

    // Close 1008, audit once; not an init failure, so an impostor never hits the cooldown
    async #refuseContested(
        session: SessionState,
        shellyID: string,
        intent?: AdmissionIntent
    ): Promise<void> {
        this.shared.ingressTrace.ingressDropped(shellyID, SESSION_IN_USE);
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(1008, SESSION_IN_USE);
        }
        const organizationId =
            intent?.organization_id ||
            session.ingressOrganizationId ||
            gatelessDeviceOrg();
        if (!organizationId) return;
        try {
            await logDeviceIngressAudit({
                kind: 'handshake_rejected',
                organizationId,
                actor: 'device',
                subjectId: shellyID,
                success: false,
                details: {
                    reasonCode: SESSION_IN_USE,
                    reportedExternalId: shellyID,
                    credentialProven: session.credentialProven
                }
            });
        } catch (err) {
            this.shared.logger.warn(
                'contested-session audit failed for %s',
                shellyID,
                {
                    err
                }
            );
        }
    }

    // Every socket the credentialed gate didn't register passes this one admission check
    #takeRecognizedSlot(
        session: SessionState,
        shellyID: string,
        intent?: AdmissionIntent
    ): void {
        if (session.ingressConnectionId || session.recognizedConnectionId) {
            return;
        }
        const admission = this.shared.gateService.admitRecognizedConnection(
            {
                request: session.request,
                reportedExternalId: shellyID,
                organizationId:
                    intent?.organization_id ||
                    session.ingressOrganizationId ||
                    gatelessDeviceOrg() ||
                    '',
                closeConnection: (reason) => {
                    if (session.ws.readyState === session.ws.OPEN) {
                        session.ws.close(1008, reason);
                    }
                }
            },
            this.shared.gate
        );
        if (admission.reason) {
            session.ws.close(1008, admission.reason);
            throw new ApproveRejectedError(shellyID, admission.reason);
        }
        session.recognizedConnectionId = admission.connectionId;
    }

    #refuseIfClosed(session: SessionState, shellyID: string): void {
        if (session.ws.readyState === session.ws.OPEN) return;
        throw new ApproveRejectedError(shellyID, 'socket_already_closed');
    }

    #refuseIfInCooldown(session: SessionState, shellyID: string): void {
        const gate = this.shared.deviceInitFailureTracker.check(shellyID);
        if (gate.allowed) return;
        this.recorder.incrementCounter(CONN_METRIC.deviceInitsCooldownRejected);
        session.ws.close(CLOSE_TRY_AGAIN_LATER, 'init_cooldown');
        throw new ApproveRejectedError(shellyID, 'init_cooldown');
    }

    async #waitForLocalSlot(
        session: SessionState,
        shellyID: string
    ): Promise<SlotHandle> {
        const acquiring = this.shared.initSlotRegistry.acquire(shellyID);
        if (acquiring === null) {
            session.ws.close(CLOSE_TRY_AGAIN_LATER, 'init_queue_full');
            throw new ApproveRejectedError(shellyID, 'init_queue_full');
        }
        let handle: SlotHandle;
        try {
            handle = await acquiring;
        } catch (err) {
            // The slot wait was pruned for sitting in the queue too long.
            if (
                err instanceof Error &&
                err.message === INIT_QUEUE_STALE_REASON
            ) {
                if (session.ws.readyState === session.ws.OPEN) {
                    session.ws.close(
                        CLOSE_TRY_AGAIN_LATER,
                        INIT_QUEUE_STALE_REASON
                    );
                }
                throw new ApproveRejectedError(
                    shellyID,
                    INIT_QUEUE_STALE_REASON
                );
            }
            throw err;
        }
        if (session.ws.readyState === session.ws.OPEN) return handle;
        // Socket died while we waited — give the slot straight back.
        this.shared.initSlotRegistry.release(handle);
        throw new ApproveRejectedError(shellyID, 'socket_closed_after_queue');
    }

    async #runAdmittedRegistration(ctx: AdmissionContext): Promise<void> {
        const clusterSlot = await acquireClusterInitSlot();
        if (!clusterSlot.ok) {
            this.recorder.incrementCounter(CONN_METRIC.clusterInitsFull);
            ctx.session.ws.close(CLOSE_TRY_AGAIN_LATER, 'cluster_inits_full');
            throw new ApproveRejectedError(ctx.shellyID, 'cluster_inits_full');
        }
        if (ctx.session.ws.readyState !== ctx.session.ws.OPEN) {
            await releaseClusterSlot(clusterSlot);
            throw new ApproveRejectedError(
                ctx.shellyID,
                'socket_closed_after_cluster_wait'
            );
        }
        try {
            await this.#performAndRecord(ctx);
        } finally {
            await releaseClusterSlot(clusterSlot);
        }
    }

    async #performAndRecord(ctx: AdmissionContext): Promise<void> {
        const startMs = Date.now();
        try {
            ctx.session.listener &&
                ctx.session.ws.removeListener('message', ctx.session.listener);
            const registered =
                await this.shared.admissionFlow.performAdmittedRegistration(
                    {
                        session: ctx.session,
                        admittedShellyID: ctx.shellyID,
                        message: ctx.message,
                        setStage: ctx.handle.setStage,
                        signal: ctx.handle.signal,
                        openAdmission: ctx.openAdmission
                    },
                    this.#admissionDeps
                );
            if (!registered) {
                throw new ApproveRejectedError(ctx.shellyID, 'register_failed');
            }
        } catch (err) {
            if (err instanceof SessionContestedError) throw err;
            this.shared.deviceInitFailureTracker.recordFailure(ctx.shellyID);
            this.recorder.incrementCounter(CONN_METRIC.deviceInitsFailed);
            throw err;
        }
        this.shared.recordInitOutcome(ctx.shellyID, Date.now() - startMs);
    }

    // Polite close: DB DENIED blocks re-entry, flash untouched, admin can un-deny remotely
    #onDeny(session: SessionState, shellyID: string): void {
        session.ws.removeListener('message', session.listener);
        void recordIngressRejectedSafe(this.shared, {
            shellyID,
            transport: socketTransport(session),
            reasonCode: 'identity_disabled',
            detail: 'wr_denied'
        });
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(1008, 'wr_denied');
        }
    }

    // TTL / capacity eviction. Same as onDeny — polite close.
    #onEvict(session: SessionState, shellyID: string): void {
        session.ws.removeListener('message', session.listener);
        void recordIngressRejectedSafe(this.shared, {
            shellyID,
            transport: socketTransport(session),
            reasonCode: 'connection_cap_reached',
            detail: 'wr_evicted'
        });
        if (session.ws.readyState === session.ws.OPEN) {
            session.ws.close(1000, 'wr_evicted');
        }
    }

    // Destructive: rewrites WS config and reboots; recovery needs factory reset; admin opt-in
    #onQuarantine(session: SessionState, shellyID: string): void {
        session.ws.removeListener('message', session.listener);
        if (session.ws.readyState !== session.ws.OPEN) {
            this.shared.logger.warn(
                'Quarantine skipped — socket already closed for %s',
                shellyID
            );
            return;
        }
        void recordIngressRejectedSafe(this.shared, {
            shellyID,
            transport: socketTransport(session),
            reasonCode: 'operator_quarantine',
            detail: 'wr_quarantined'
        });
        session.ws.send(ShellyWebsocketHandler.UNSET_WS_CONFIG);
        session.ws.send(ShellyWebsocketHandler.REBOOT_SHELLY);
        session.ws.close(1008, 'wr_quarantined');
    }
}

function reasonCodeForApproveError(
    err: unknown
): 'connection_cap_reached' | 'malformed_handshake' {
    if (!(err instanceof ApproveRejectedError)) return 'malformed_handshake';
    if (
        err.reason === 'connection_cap_reached' ||
        err.reason.includes('queue') ||
        err.reason.includes('cluster')
    ) {
        return 'connection_cap_reached';
    }
    return 'malformed_handshake';
}

async function recordIngressAcceptedSafe(
    shared: ShellyWebsocketHandlerShared,
    input: Parameters<ShellyIngressRecorder['recordShellyIngressAccepted']>[0]
): Promise<void> {
    try {
        await shared.recorder.recordShellyIngressAccepted(input);
    } catch (err) {
        shared.logger.debug('device ingress accepted record failed', {err});
    }
}

async function recordIngressRejectedSafe(
    shared: ShellyWebsocketHandlerShared,
    input: Parameters<ShellyIngressRecorder['recordShellyIngressRejected']>[0]
): Promise<void> {
    try {
        await shared.recorder.recordShellyIngressRejected(input);
    } catch (err) {
        shared.logger.debug('device ingress rejected record failed', {err});
    }
}

async function recordQueuedSafe(
    shared: ShellyWebsocketHandlerShared,
    input: Parameters<ShellyIngressRecorder['recordShellyIngressQueued']>[0]
): Promise<void> {
    try {
        await shared.recorder.recordShellyIngressQueued(input);
    } catch (err) {
        shared.logger.debug('device ingress waiting-room record failed', {
            err
        });
    }
}

// Fail-open on Redis outage so a blip can't lock out the fleet; exported for tests
export async function legacyIpHandshakeAllowed(
    request: IncomingMessage
): Promise<boolean> {
    const hash = hashRemoteAddress(
        clientAddress(request, tuning.deviceIngress.trustedProxyCidrs)
    );
    // Lazy import keeps pure tests off the Redis barrel.
    const {rateLimiter} = await import(
        '../../../../../../../platform/redis/services/redisServices.service.js'
    );
    const perMinute = tuning.deviceIngress.handshakesPerIpPerMinute;
    return rateLimiter.consume(
        `device-ingress:ip:${hash ?? 'unknown'}`,
        perMinute,
        perMinute / 60
    );
}

/** The state every handler of the process shares; ShellyWebsocketHandlerFactory owns it and hands it to each handler. */
export interface ShellyWebsocketHandlerShared {
    logger: CategoryLogger;
    initSlotRegistry: InitSlotRegistry;
    deviceInitFailureTracker: DeviceInitFailureTracker;
    gatheredData: GatheredDeviceData;
    probeConcurrency: ProbeConcurrency;
    enrichment: WaitingRoomSnapshotEnrichment;
    deviceSocketRpc: DeviceConnectionDeviceSocketRpcService;
    admission: AdmissionDeps;
    gate: ShellyIngressGateCallerDeps;
    gateService: ShellyIngressGate;
    recorder: ShellyIngressRecorder;
    sessionProof: SessionProof;
    auditBuffer: IngressAuditBuffer;
    ingressTrace: IngressTrace;
    waitingRoomProbes: WaitingRoomProbeRegistry;
    waitingRoom: WaitingRoom.WaitingRoom;
    admissionFlow: ShellyAdmissionFlow;
    websocketService: AbstractWebsocketHandlerService;
    recordInitOutcome(shellyID: string, durationMs: number): void;
}

export type ShellyWebsocketHandlerDeps = {
    execInternal?: typeof execInternal;
    admission?: AdmissionDeps;
    evaluateIngressGate?: ShellyIngressGate['evaluateShellyIngressGate'];
};
