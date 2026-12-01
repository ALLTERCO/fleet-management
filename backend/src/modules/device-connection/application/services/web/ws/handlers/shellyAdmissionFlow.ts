// Post-approval registration; side effects go through AdmissionDeps so tests need no DB

import {Injectable} from '@nestjs/common';
import {fireAndForget} from '@platform/shared/services/fireAndForget';
import {diffStatus} from '@platform/shared/utils/statusMerge';
import {
    type InitMessage,
    initialStatusFor
} from '@platform/web/utils/ws/handlers/webShellyInitMessage.util';
import {CLOSE_TRY_AGAIN_LATER} from '@platform/web/utils/ws/webCloseCodes.util';

import {AdmissionRevokedError} from '../../../../../../devices/application/types/devicesAdmissionRevokedError.types';
import {CONN_METRIC} from '../../../../types/deviceConnectionMetrics.types';
import {identityMismatchAuditEntry} from '../../../../utils/deviceConnectionAdmittedIdentity.util';
import {assessDeviceHealth} from '../../../../utils/deviceIngress/postAcceptHealth';
import {IngressTrace} from '../../../deviceIngress/ingressTrace';
import {
    checkAdmittedIdentity,
    type IdentityMismatchError
} from './admittedIdentity';

import type {ConnectedShellyDevice} from '@modules/devices/public/types/devices.device.types';
import type {PathChange, ShellyMessageIncoming} from '@platform/rpc/types';
import type {InitStage} from '@platform/web/services/ws/handlers/webInitSlotRegistry.service';
import type WebSocket from 'ws';
import type {DeviceRuntimeOwnershipLease} from '../../../../types/deviceConnectionFence.types';
import type {AdmissionSession} from '../../../../types/deviceConnectionShellyAdmissionFlow.types';
import type {TakeoverVerdict} from '../../../../types/deviceIngress/deviceConnectionSessionProof.types';
import type {AdmissionDeps} from '../../../../types/web/ws/handlers/deviceConnectionShellyAdmissionFlow.types';
import type {WebSocketTransport} from '../../../transport/WebsocketTransport';

// The registration lost the id to a live session after the verdict was made.
export class SessionContestedError extends Error {
    constructor(readonly shellyID: string) {
        super(`session for ${shellyID} is in use`);
        this.name = 'SessionContestedError';
    }
}

interface AdmittedRegistrationInput {
    session: AdmissionSession;
    admittedShellyID: string;
    message: InitMessage;
    // Marks init phase for the slot watchdog, so a reclaim names where it stuck.
    setStage?: (stage: InitStage) => void;
    // Slot watchdog cancellation, checked before every irreversible registration side effect
    signal?: AbortSignal;
    // Waiting Room off: nothing admitted the device, so registration needs no ALLOWED row
    openAdmission?: boolean;
}

// A device the row does not allow any more is refused for good; anything else may retry
function closeAfterFailedRegistration(
    session: AdmissionSession,
    err: unknown
): void {
    if (session.ws.readyState !== session.ws.OPEN) return;
    if (err instanceof AdmissionRevokedError) {
        session.ws.close(1008, 'admission_revoked');
        return;
    }
    session.ws.close(CLOSE_TRY_AGAIN_LATER, 'register_failed');
}

function commitRegistration(
    input: {
        shelly: ConnectedShellyDevice;
        admittedShellyID: string;
        initStart: number;
        ownershipLease: DeviceRuntimeOwnershipLease;
        session: AdmissionSession;
    },
    deps: AdmissionDeps
): void {
    deps.bindRuntimeOwnership(input.shelly, input.ownershipLease);
    deps.deviceCollector.register(input.shelly);
    deps.sessionProof.noteSession(
        input.admittedShellyID,
        input.session.ws,
        input.session.credentialProven === true
    );
    deps.observability.recordInitDuration(
        input.admittedShellyID,
        Date.now() - input.initStart
    );
}

interface ConnectSnapshot {
    shelly: ConnectedShellyDevice;
    message: InitMessage;
    // What changed while the device was away; empty for a first connect.
    offlineChanges: PathChange[];
}

async function runPostRegisterTasks(
    input: ConnectSnapshot & {initialStatus: unknown},
    deps: AdmissionDeps
): Promise<void> {
    if (input.initialStatus) {
        await pushInitialStatusSafe(input, deps);
    }
    enrichBTHomeSafe(input.shelly, deps);
    reportDeviceHealth(input.shelly, deps);
}

// Post-accept sanity — flag (never fail) a device that came up wrong.
function reportDeviceHealth(
    shelly: ConnectedShellyDevice,
    deps: AdmissionDeps
): void {
    const health = assessDeviceHealth(shelly.status, shelly.entities.length);
    if (health.ok) return;
    deps.observability.incrementCounter(CONN_METRIC.devicePostAcceptUnhealthy);
    deps.logger.warn(
        'device %s came up with issues: %s',
        shelly.shellyID,
        health.issues.join('; ')
    );
}

async function pushInitialStatusSafe(
    snapshot: ConnectSnapshot,
    deps: AdmissionDeps
): Promise<void> {
    const {message} = snapshot;
    // Canonical type requires `dst` though only `params` is read; avoids an `as any`
    const req: ShellyMessageIncoming = {
        src: message.src,
        dst: message.dst ?? '',
        method: message.method,
        params: message.params
    };
    try {
        await deps.statusSelectivePush(req, snapshot.shelly, {
            changes: snapshot.offlineChanges,
            observation: 'reconnect'
        });
    } catch (err) {
        deps.logger.error('Status Selective push failed', {err});
    }
}

function enrichBTHomeSafe(
    shelly: ConnectedShellyDevice,
    deps: AdmissionDeps
): void {
    // Best-effort: log failures at debug so a degraded BTHome inventory is not hidden
    shelly.enrichBTHomeDeviceMeta().catch((err) => {
        deps.logger.debug('enrichBTHomeDeviceMeta failed', {err});
    });
}

async function writeMismatchAudit(
    err: IdentityMismatchError,
    deps: AdmissionDeps
): Promise<void> {
    try {
        await deps.auditLogger.log(
            identityMismatchAuditEntry({
                admittedShellyID: err.admittedShellyID,
                registeredShellyID: err.registeredShellyID
            })
        );
    } catch (auditErr) {
        deps.logger.error('identity-mismatch audit write failed', {
            err: auditErr
        });
    }
}

function tearDownImpostor(
    shelly: ConnectedShellyDevice,
    deps: AdmissionDeps
): void {
    try {
        shelly.destroy({skipDeleteEvent: true});
    } catch (destroyErr) {
        deps.logger.warn('shelly.destroy after identity mismatch failed', {
            err: destroyErr
        });
    }
}

/** What ShellyAdmissionFlow offers its takers. */
interface ShellyAdmissionFlowContract
    extends Pick<ShellyAdmissionFlow, 'performAdmittedRegistration'> {}

@Injectable()
export class ShellyAdmissionFlow implements ShellyAdmissionFlowContract {
    public constructor(private readonly ingressTrace: IngressTrace) {}

    // Top-level error wrapper. Pure error handling — no business logic.
    async performAdmittedRegistration(
        input: AdmittedRegistrationInput,
        deps: AdmissionDeps
    ): Promise<boolean> {
        let ownershipLease: DeviceRuntimeOwnershipLease | null = null;
        try {
            input.signal?.throwIfAborted();
            ownershipLease = await deps.claimRuntimeOwnership(
                input.admittedShellyID,
                input.session.credentialProven === true
            );
            input.signal?.throwIfAborted();
            if (!ownershipLease) {
                throw new Error('device connection is owned by another server');
            }
            const registered = await this.runRegistration(
                input,
                ownershipLease,
                deps
            );
            if (!registered) {
                await deps.releaseRuntimeOwnership(ownershipLease);
            }
            return registered;
        } catch (err) {
            if (ownershipLease) {
                await deps.releaseRuntimeOwnership(ownershipLease);
            }
            // A contested id is not an init failure; counting it lets an impostor lock out the real one
            if (err instanceof SessionContestedError) {
                input.session.ws.close(1008, 'session_in_use');
                throw err;
            }
            this.recordRegistrationFailure(input.admittedShellyID, err, deps);
            closeAfterFailedRegistration(input.session, err);
            return false;
        }
    }

    // Happy path only; identity mismatch is handled inline, so the outer catch sees real failures
    private async runRegistration(
        input: AdmittedRegistrationInput,
        ownershipLease: DeviceRuntimeOwnershipLease,
        deps: AdmissionDeps
    ): Promise<boolean> {
        const {session, admittedShellyID, message} = input;
        const initStart = Date.now();
        const initialStatus = initialStatusFor(message);

        deps.logger.info(
            'Registering new websocket client for shellyID:[%s] (trigger: %s)',
            admittedShellyID,
            message.method
        );

        // Reuse the gather transport if any, else build one.
        const transport = session.transport ?? deps.buildTransport(session.ws);
        // Reuse data gathered while waiting, else gather over the socket; both honor slot signal
        const gathered = await deps.takeGatheredData?.(admittedShellyID, {
            signal: input.signal
        });
        input.signal?.throwIfAborted();
        // Reuse should dominate; a spike in fresh probes means accepts are outrunning the gather.
        const reusedGather = Boolean(
            gathered && deps.factory.assembleFromGathered
        );
        deps.observability.incrementCounter(
            reusedGather
                ? 'device_accept_gather_reused'
                : 'device_accept_fresh_probe'
        );
        const admission = input.openAdmission
            ? undefined
            : {shellyID: admittedShellyID};
        const shelly =
            gathered && deps.factory.assembleFromGathered
                ? await deps.factory.assembleFromGathered(
                      transport,
                      gathered,
                      admission
                  )
                : await deps.factory.fromWebsocket(
                      transport,
                      input.signal,
                      admission
                  );
        input.signal?.throwIfAborted();

        const mismatch = checkAdmittedIdentity(
            admittedShellyID,
            shelly.shellyID
        );
        if (mismatch !== null) {
            await this.refuseIdentityMismatch(
                {session, err: mismatch, shelly},
                deps
            );
            return false;
        }

        input.signal?.throwIfAborted();
        const proven = session.credentialProven === true;
        if (
            !deps.sessionProof.mayCommit({
                shellyID: admittedShellyID,
                newcomer: session.ws,
                proven,
                verdict: session.takeoverVerdict
            })
        ) {
            deps.observability.incrementCounter(
                CONN_METRIC.deviceTakeoverRefusedTotal
            );
            tearDownImpostor(shelly, deps);
            throw new SessionContestedError(admittedShellyID);
        }
        // Read before register retires it: the last state held for this device.
        const previous = deps.deviceCollector.getDevice(admittedShellyID);
        if (initialStatus) shelly.setStatus(initialStatus);
        const offlineChanges = previous
            ? diffStatus(previous.status, shelly.status)
            : [];
        commitRegistration(
            {
                shelly,
                admittedShellyID,
                initStart,
                ownershipLease,
                session
            },
            deps
        );
        // Operational finish — device.list returns it, commands work now.
        this.ingressTrace.ingressRegistered(
            admittedShellyID,
            `${reusedGather ? 'reused gather' : 'fresh probe'}, ${shelly.entities.length} entities`
        );
        input.setStage?.('post-register');
        // Registration is done; enrichment must not hold an init slot or slow admission throughput
        fireAndForget('device-init.post-register', () =>
            runPostRegisterTasks(
                {shelly, message, initialStatus, offlineChanges},
                deps
            )
        );
        return true;
    }

    // Id mismatch: close socket, record trail, keep impostor data out of DeviceCollector
    private async refuseIdentityMismatch(
        input: {
            session: AdmissionSession;
            err: IdentityMismatchError;
            shelly: ConnectedShellyDevice;
        },
        deps: AdmissionDeps
    ): Promise<void> {
        deps.observability.incrementCounter(
            CONN_METRIC.deviceIdentityMismatchTotal
        );
        this.ingressTrace.ingressDropped(
            input.err.admittedShellyID,
            'identity_mismatch'
        );
        deps.logger.warn(
            'shelly identity mismatch — admitted=%s, registered=%s',
            input.err.admittedShellyID,
            input.err.registeredShellyID
        );
        await writeMismatchAudit(input.err, deps);
        tearDownImpostor(input.shelly, deps);
        if (input.session.ws.readyState === input.session.ws.OPEN) {
            input.session.ws.close(1008, 'identity_mismatch');
        }
    }

    private recordRegistrationFailure(
        admittedShellyID: string,
        err: unknown,
        deps: AdmissionDeps
    ): void {
        this.ingressTrace.ingressDropped(admittedShellyID, 'register_failed');
        deps.logger.error(
            'Failed to register device shellyID:[%s]',
            admittedShellyID,
            {err}
        );
    }
}
