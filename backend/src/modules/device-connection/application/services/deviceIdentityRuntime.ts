import {randomUUID} from 'node:crypto';

import {flush as flushAuditLog} from '@modules/audit/public/audit.bridge';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {type DeviceOwnershipFenceMode, tuning} from '@platform/config/tuning';
import {
    callMethod,
    extractScalar,
    extractScalarBoolean,
    queryRows
} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    deviceIdentityFence,
    deviceOwnership,
    deviceSignals,
    kv
} from '@platform/redis/services/redisServices.service';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';

import {CONN_METRIC} from '../types/deviceConnectionMetrics.types';
import {
    ackKey,
    IDENTITY_FENCE_TTL_MS,
    OWNERSHIP_HEARTBEAT_MS,
    OWNERSHIP_RENEW_DEADLINE_MS,
    OWNERSHIP_TTL_MS,
    sameOwnershipLease
} from '../utils/deviceConnectionIdentityRuntime.util';
import {DEVICE_SEEN_STAMP_INTERVAL_MS} from '../utils/deviceConnectionSeenQueue.util';
import {DeviceConnectionFence, fenceMode} from './deviceConnectionFence';
import {connectionDevices} from './ports/devices.slot';
import {ShellyMessageHandler} from './ShellyMessageHandler';

import type {FullLiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {
    DeviceOwnershipClaim,
    DeviceOwnershipRenewal,
    DeviceSignal
} from '@platform/redis/ports';
import type {EpochClaimResult} from '../types/deviceConnectionDeviceIdentityRuntime.types';
import type {DeviceRuntimeOwnershipLease} from '../types/deviceConnectionFence.types';

const ACK_TTL_SEC = 30;
const ACK_TIMEOUT_MS = 5_000;
const ACK_POLL_MS = 25;
const OWNERSHIP_HEARTBEAT_BATCH_SIZE = 256;

interface OwnershipDeps {
    claim(
        lease: DeviceRuntimeOwnershipLease,
        ttlMs: number
    ): Promise<DeviceOwnershipClaim>;
    heartbeatMany(
        leases: readonly DeviceRuntimeOwnershipLease[],
        ttlMs: number,
        reclaimMissing?: boolean
    ): Promise<readonly DeviceOwnershipRenewal[]>;
    release(lease: DeviceRuntimeOwnershipLease): Promise<void>;
    claimEpoch(
        lease: DeviceRuntimeOwnershipLease,
        proven: boolean
    ): Promise<EpochClaimResult>;
    releaseEpochs(
        leases: readonly DeviceRuntimeOwnershipLease[]
    ): Promise<void>;
    // The epoch now held for the incumbent, or null when the row moved on.
    restoreEpoch(
        newcomer: DeviceRuntimeOwnershipLease,
        incumbent: DeviceRuntimeOwnershipLease
    ): Promise<number | null>;
    publishTakeover(shellyID: string, epoch: number): Promise<void>;
    probeDatabase(): Promise<boolean>;
    fenceMode(): DeviceOwnershipFenceMode;
    disconnect(shellyIDs: readonly string[]): void;
    now(): number;
}

interface IdentityFenceDeps {
    acquire(
        shellyIDs: readonly string[],
        token: string,
        ttlMs: number
    ): Promise<boolean>;
    release(shellyIDs: readonly string[], token: string): Promise<void>;
    prepare(oldShellyID: string, newShellyID: string): Promise<void>;
    operationId(): string;
}

interface IdentityFlushDeps {
    telemetry(): Promise<void>;
    events(): Promise<void>;
    audit(): Promise<void>;
}

interface IdentityRuntimeDeps {
    disconnect(shellyIDs: readonly string[]): void;
    flush(): Promise<void>;
    publish(input: {
        kind: 'identity-changing';
        shellyID: string;
        previousShellyID: string;
        operationId: string;
    }): Promise<void>;
    owner(shellyID: string): Promise<string | null>;
    instanceId(): string;
    readAck(key: string): Promise<string | null>;
    writeAck(key: string, ttlSec: number): Promise<void>;
    sleep(ms: number): Promise<void>;
    operationId(): string;
    now(): number;
}

/** What DeviceIdentityRuntime offers its takers. */
interface DeviceIdentityRuntimeContract
    extends Pick<
        DeviceIdentityRuntime,
        | 'claimDeviceRuntimeOwnership'
        | 'releaseDeviceRuntimeOwnership'
        | 'releaseAllDeviceRuntimeOwnership'
        | 'bindDeviceRuntimeOwnership'
        | 'releaseDeviceRuntimeOwnershipForDevice'
        | 'heartbeatDeviceRuntimeOwnership'
        | 'closeFencedDeviceLeases'
        | 'handlePeerTakeoverSignal'
        | 'startDeviceOwnershipHeartbeat'
        | 'stopDeviceOwnershipHeartbeat'
        | 'withDeviceIdentityChange'
        | 'flushDeviceIdentityBuffers'
        | 'handleIdentityChangingSignal'
        | 'handlePeerIdentityChangingSignal'
        | 'prepareDeviceIdentityChange'
    > {}

@Injectable()
export class DeviceIdentityRuntime implements DeviceIdentityRuntimeContract {
    // An unproven connect may take over a device unstamped for two presence intervals.
    private static readonly EPOCH_STALE_MS = 2 * DEVICE_SEEN_STAMP_INTERVAL_MS;

    private readonly deviceOwnershipLeases = new WeakMap<
        FullLiveDevice,
        DeviceRuntimeOwnershipLease
    >();

    // A claim that has not registered yet, and the same-process lease it replaced.
    private readonly boundLeases = new WeakSet<DeviceRuntimeOwnershipLease>();

    private readonly displacedLeases = new WeakMap<
        DeviceRuntimeOwnershipLease,
        DeviceRuntimeOwnershipLease
    >();

    // Leases whose last renew got no answer; the next answered renew may re-set a missing key.
    private readonly uncertainDeviceLeases =
        new WeakSet<DeviceRuntimeOwnershipLease>();

    // Monotonic time until which an unanswered renew may keep the lease.
    private readonly leaseRenewDeadlines = new WeakMap<
        DeviceRuntimeOwnershipLease,
        number
    >();

    private ownershipHeartbeat: ReturnType<typeof setInterval> | null = null;

    private ownershipHeartbeatPass: Promise<void> | null = null;

    // Since when this node reached neither store (enforce mode only).
    private isolatedSince: number | null = null;

    private readonly ownershipDeps: OwnershipDeps = {
        claim: (lease, ttlMs) => deviceOwnership.claim(lease, ttlMs),
        heartbeatMany: (leases, ttlMs, reclaimMissing) =>
            deviceOwnership.heartbeatMany(leases, ttlMs, reclaimMissing),
        release: (lease) => deviceOwnership.release(lease),
        claimEpoch: DeviceIdentityRuntime.claimEpochInPostgres,
        releaseEpochs: DeviceIdentityRuntime.releaseEpochsInPostgres,
        restoreEpoch: DeviceIdentityRuntime.restoreEpochInPostgres,
        publishTakeover: (shellyID, epoch) =>
            deviceSignals.publish({kind: 'taken-over', shellyID, epoch}),
        probeDatabase: DeviceIdentityRuntime.databaseAnswers,
        fenceMode,
        disconnect: (...args) =>
            this.devicesHelpers.dropDeviceConnections(...args),
        now: () => performance.now()
    };

    private readonly defaultDeps: IdentityRuntimeDeps = {
        disconnect: (...args) =>
            this.devicesHelpers.dropDeviceConnections(...args),
        flush: this.flushDeviceIdentityBuffers.bind(this),
        publish: (input) => deviceSignals.publish(input),
        owner: (shellyID) => deviceOwnership.owner(shellyID),
        instanceId: getInstanceId,
        readAck: (key) => kv.get(key),
        writeAck: (key, ttlSec) => kv.set(key, '1', ttlSec),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        operationId: randomUUID,
        now: Date.now
    };

    constructor(
        private readonly fence: DeviceConnectionFence,
        private readonly messageHandler: ShellyMessageHandler,
        private readonly devicesHelpers: DevicesReadsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        // A disconnect frees this process's ownership of the device.
        connectionDevices.onDeviceDisconnect((device) =>
            this.releaseDeviceRuntimeOwnershipForDevice(device)
        );
        this.fence.onFencedLeases((leaseIds) =>
            this.closeFencedDeviceLeases(leaseIds)
        );
    }

    // The PostgreSQL claim. Refusals and outages are counted by reason.
    private async claimEpoch(
        deps: OwnershipDeps,
        lease: DeviceRuntimeOwnershipLease,
        proven: boolean,
        enforce: boolean
    ): Promise<boolean> {
        let result: EpochClaimResult;
        try {
            result = await deps.claimEpoch(lease, proven);
        } catch {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_epoch_claim_refused_total',
                {reason: 'unavailable'}
            );
            return false;
        }
        if (!result.claimed) {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_epoch_claim_refused_total',
                {reason: result.reason ?? 'busy'}
            );
            return false;
        }
        lease.epoch = result.epoch;
        if (result.previousOwner && result.previousOwner !== lease.ownerId) {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_takeover_total',
                {
                    proven: String(proven)
                }
            );
            // Best effort: the fence, not this signal, stops the old owner's writes.
            if (enforce) {
                void deps
                    .publishTakeover(lease.shellyID, result.epoch)
                    .catch(() => undefined);
            }
        }
        return true;
    }

    async claimDeviceRuntimeOwnership(
        shellyID: string,
        options: Partial<OwnershipDeps> & {proven?: boolean} = {}
    ): Promise<DeviceRuntimeOwnershipLease | null> {
        const {proven = false, ...overrides} = options;
        const deps = {...this.ownershipDeps, ...overrides};
        const mode = deps.fenceMode();
        const lease: DeviceRuntimeOwnershipLease = {
            shellyID,
            ownerId: getInstanceId(),
            leaseId: randomUUID()
        };
        const claimedAt = deps.now();
        if (mode === 'enforce') {
            // PostgreSQL decides; a PostgreSQL outage blocks only new connects.
            if (!(await this.claimEpoch(deps, lease, proven, true)))
                return null;
            // The Redis owner key is only a hint now.
            void deps.claim(lease, OWNERSHIP_TTL_MS).catch(() => undefined);
        } else {
            const claim = await deps.claim(lease, OWNERSHIP_TTL_MS);
            // An unknown claim is refused too, so no second owner appears during an outage.
            if (claim !== 'claimed') {
                this.observabilityRecorder.incrementCounter(
                    claim === 'unknown'
                        ? 'device_ownership_claim_unknown_total'
                        : 'device_ownership_claim_rejected_total'
                );
                return null;
            }
            // Shadow: the epoch is claimed and counted but never refuses the connect.
            if (mode === 'shadow')
                await this.claimEpoch(deps, lease, proven, false);
        }
        this.leaseRenewDeadlines.set(
            lease,
            claimedAt + OWNERSHIP_RENEW_DEADLINE_MS
        );
        const incumbent = this.fence.ownedDeviceLeases.get(shellyID);
        if (incumbent) this.displacedLeases.set(lease, incumbent);
        this.fence.ownedDeviceLeases.set(shellyID, lease);
        this.observabilityRecorder.setGauge(
            CONN_METRIC.deviceOwnershipLeases,
            this.fence.ownedDeviceLeases.size
        );
        return lease;
    }

    async releaseDeviceRuntimeOwnership(
        lease: DeviceRuntimeOwnershipLease,
        overrides: Partial<OwnershipDeps> = {}
    ): Promise<void> {
        if (
            !sameOwnershipLease(
                this.fence.ownedDeviceLeases.get(lease.shellyID),
                lease
            )
        ) {
            return;
        }
        this.fence.ownedDeviceLeases.delete(lease.shellyID);
        this.observabilityRecorder.setGauge(
            CONN_METRIC.deviceOwnershipLeases,
            this.fence.ownedDeviceLeases.size
        );
        await (overrides.release ?? this.ownershipDeps.release)(lease);
        if ((overrides.fenceMode ?? fenceMode)() === 'off') return;
        const incumbent = this.displacedLeases.get(lease);
        const live = this.devicesHelpers.getDevice(lease.shellyID);
        if (
            !this.boundLeases.has(lease) &&
            incumbent &&
            live &&
            this.deviceOwnershipLeases.get(live) === incumbent &&
            !this.fence.ownedDeviceLeases.has(lease.shellyID)
        ) {
            // A never-registered newcomer returns the device to the live socket; renew re-sets its key
            this.fence.ownedDeviceLeases.set(lease.shellyID, incumbent);
            this.uncertainDeviceLeases.add(incumbent);
            this.observabilityRecorder.setGauge(
                CONN_METRIC.deviceOwnershipLeases,
                this.fence.ownedDeviceLeases.size
            );
            await this.restoreIncumbentEpoch(lease, incumbent, overrides);
        } else {
            await this.releaseEpochsQuietly([lease], overrides);
        }
    }

    // PostgreSQL names the newcomer; pass its epoch to the incumbent or its writes are fenced
    private async restoreIncumbentEpoch(
        newcomer: DeviceRuntimeOwnershipLease,
        incumbent: DeviceRuntimeOwnershipLease,
        overrides: Partial<OwnershipDeps>
    ): Promise<void> {
        // The newcomer never reached PostgreSQL, so the row still names the incumbent.
        if (newcomer.epoch === undefined) return;
        let epoch: number | null;
        try {
            epoch = await (
                overrides.restoreEpoch ?? this.ownershipDeps.restoreEpoch
            )(newcomer, incumbent);
        } catch {
            epoch = null;
        }
        if (epoch === null) {
            // A newer claim won, or PostgreSQL did not answer: the fence decides.
            this.observabilityRecorder.incrementLabeledCounter(
                'device_epoch_claim_refused_total',
                {reason: 'restore_failed'}
            );
            return;
        }
        incumbent.epoch = epoch;
        this.fence.noteRestoredEpoch(incumbent);
    }

    // A failed release only delays an unproven takeover until the device is stale.
    private async releaseEpochsQuietly(
        leases: readonly DeviceRuntimeOwnershipLease[],
        overrides: Partial<OwnershipDeps>
    ): Promise<void> {
        if ((overrides.fenceMode ?? fenceMode)() === 'off') return;
        try {
            await (overrides.releaseEpochs ?? this.ownershipDeps.releaseEpochs)(
                leases
            );
        } catch {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_epoch_claim_refused_total',
                {reason: 'release_failed'}
            );
        }
    }

    /** Release leases on shutdown: stale ones refuse reconnects for 30s; failures swallowed */
    async releaseAllDeviceRuntimeOwnership(
        overrides: Partial<OwnershipDeps> = {}
    ): Promise<number> {
        const release = overrides.release ?? this.ownershipDeps.release;
        const leases = [...this.fence.ownedDeviceLeases.values()];
        this.fence.ownedDeviceLeases.clear();
        this.observabilityRecorder.setGauge(
            CONN_METRIC.deviceOwnershipLeases,
            0
        );
        let released = 0;
        for (const lease of leases) {
            try {
                await release(lease);
                released += 1;
            } catch {
                // The TTL expires it shortly; a shutdown must not stall on one key.
            }
        }
        await this.releaseEpochsQuietly(leases, overrides);
        return released;
    }

    bindDeviceRuntimeOwnership(
        device: FullLiveDevice,
        lease: DeviceRuntimeOwnershipLease
    ): void {
        if (device.shellyID !== lease.shellyID) {
            throw new Error('device ownership lease identity mismatch');
        }
        this.deviceOwnershipLeases.set(device, lease);
        this.boundLeases.add(lease);
        this.fence.noteBoundLease(device.id, lease);
    }

    async releaseDeviceRuntimeOwnershipForDevice(
        device: FullLiveDevice,
        overrides: Partial<OwnershipDeps> = {}
    ): Promise<void> {
        const lease = this.deviceOwnershipLeases.get(device);
        if (!lease) return;
        this.deviceOwnershipLeases.delete(device);
        await this.releaseDeviceRuntimeOwnership(lease, overrides);
    }

    private async releaseCurrentDeviceRuntimeOwnership(
        shellyID: string
    ): Promise<void> {
        const lease = this.fence.ownedDeviceLeases.get(shellyID);
        if (lease) await this.releaseDeviceRuntimeOwnership(lease);
    }

    async heartbeatDeviceRuntimeOwnership(
        overrides: Partial<OwnershipDeps> = {}
    ): Promise<void> {
        if (this.ownershipHeartbeatPass) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceOwnershipHeartbeatCoalescedTotal
            );
            return this.ownershipHeartbeatPass;
        }
        const pass = this.runDeviceOwnershipHeartbeat(overrides).finally(() => {
            if (this.ownershipHeartbeatPass === pass)
                this.ownershipHeartbeatPass = null;
        });
        this.ownershipHeartbeatPass = pass;
        return pass;
    }

    private async runDeviceOwnershipHeartbeat(
        overrides: Partial<OwnershipDeps>
    ): Promise<void> {
        const deps = {...this.ownershipDeps, ...overrides};
        // Enforce: PostgreSQL epochs own devices, so no Redis answer closes a socket.
        const closeOnLoss = deps.fenceMode() !== 'enforce';
        const leases = [...this.fence.ownedDeviceLeases.values()];
        const startedAt = performance.now();
        let redisAnswered = false;
        this.observabilityRecorder.setGauge(
            CONN_METRIC.deviceOwnershipHeartbeatDevices,
            leases.length
        );
        this.observabilityRecorder.setGauge(
            CONN_METRIC.deviceOwnershipHeartbeatInProgress,
            1
        );
        try {
            for (
                let offset = 0;
                offset < leases.length;
                offset += OWNERSHIP_HEARTBEAT_BATCH_SIZE
            ) {
                const batch = leases.slice(
                    offset,
                    offset + OWNERSHIP_HEARTBEAT_BATCH_SIZE
                );
                const steady = batch.filter(
                    (lease) => !this.uncertainDeviceLeases.has(lease)
                );
                const recovering = batch.filter((lease) =>
                    this.uncertainDeviceLeases.has(lease)
                );
                for (const [group, reclaimMissing] of [
                    [steady, false],
                    [recovering, true]
                ] as const) {
                    if (group.length === 0) continue;
                    const sentAt = deps.now();
                    const renewals = await deps.heartbeatMany(
                        group,
                        OWNERSHIP_TTL_MS,
                        reclaimMissing
                    );
                    redisAnswered =
                        this.settleOwnershipRenewals(
                            deps,
                            group,
                            renewals,
                            sentAt,
                            closeOnLoss
                        ) || redisAnswered;
                }
            }
            if (!closeOnLoss) await this.closeIfIsolated(deps, redisAnswered);
        } finally {
            this.observabilityRecorder.setGauge(
                CONN_METRIC.deviceOwnershipHeartbeatDurationMs,
                Math.round(performance.now() - startedAt)
            );
            this.observabilityRecorder.setGauge(
                CONN_METRIC.deviceOwnershipHeartbeatInProgress,
                0
            );
            this.observabilityRecorder.setGauge(
                CONN_METRIC.deviceOwnershipLeases,
                this.fence.ownedDeviceLeases.size
            );
        }
    }

    // Returns whether Redis answered any renew of this group.
    private settleOwnershipRenewals(
        deps: OwnershipDeps,
        leases: readonly DeviceRuntimeOwnershipLease[],
        renewals: readonly DeviceOwnershipRenewal[],
        sentAt: number,
        closeOnLoss: boolean
    ): boolean {
        const now = deps.now();
        let unknown = 0;
        for (let index = 0; index < leases.length; index++) {
            const lease = leases[index];
            const renewal = renewals[index];
            if (renewal === 'held') {
                this.uncertainDeviceLeases.delete(lease);
                this.leaseRenewDeadlines.set(
                    lease,
                    sentAt + OWNERSHIP_RENEW_DEADLINE_MS
                );
                continue;
            }
            // Past the deadline the key may have expired, so unknown counts as lost.
            if (
                renewal === 'unknown' &&
                now <
                    (this.leaseRenewDeadlines.get(lease) ??
                        Number.NEGATIVE_INFINITY)
            ) {
                // Static stability: a store outage keeps the socket and the device.
                this.uncertainDeviceLeases.add(lease);
                unknown += 1;
                continue;
            }
            if (!closeOnLoss) {
                // Keep the Redis hint current: the next pass re-sets a missing key.
                this.uncertainDeviceLeases.add(lease);
                continue;
            }
            this.uncertainDeviceLeases.delete(lease);
            if (
                !sameOwnershipLease(
                    this.fence.ownedDeviceLeases.get(lease.shellyID),
                    lease
                )
            ) {
                continue;
            }
            this.fence.ownedDeviceLeases.delete(lease.shellyID);
            deps.disconnect([lease.shellyID]);
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceOwnershipLostTotal
            );
        }
        if (unknown > 0) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceOwnershipUnknownTotal,
                unknown
            );
        }
        return renewals.some((renewal) => renewal !== 'unknown');
    }

    // Node reaching neither store closes its sockets so devices reconnect to a healthy node
    private async closeIfIsolated(
        deps: OwnershipDeps,
        redisAnswered: boolean
    ): Promise<void> {
        if (redisAnswered || this.fence.ownedDeviceLeases.size === 0) {
            this.isolatedSince = null;
            return;
        }
        if (await deps.probeDatabase()) {
            this.isolatedSince = null;
            return;
        }
        const now = deps.now();
        this.isolatedSince ??= now;
        if (now - this.isolatedSince < tuning.deviceIngress.isolationCloseMs)
            return;
        this.isolatedSince = null;
        const shellyIDs = [...this.fence.ownedDeviceLeases.keys()];
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceIsolationClosedTotal,
            shellyIDs.length
        );
        deps.disconnect(shellyIDs);
    }

    // Closes this process's sockets whose lease a write fence rejected.
    closeFencedDeviceLeases(
        leaseIds: ReadonlySet<string>,
        overrides: Partial<OwnershipDeps> = {}
    ): void {
        const shellyIDs = [...this.fence.ownedDeviceLeases.values()]
            .filter((lease) => leaseIds.has(lease.leaseId))
            .map((lease) => lease.shellyID);
        if (shellyIDs.length === 0) return;
        (overrides.disconnect ?? this.ownershipDeps.disconnect)(shellyIDs);
    }

    // A peer took the device over with a newer epoch; the older socket closes.
    handlePeerTakeoverSignal(
        signal: DeviceSignal,
        overrides: Partial<OwnershipDeps> = {}
    ): void {
        const mode = (overrides.fenceMode ?? this.ownershipDeps.fenceMode)();
        if (mode !== 'enforce' || signal.kind !== 'taken-over') return;
        const lease = this.fence.ownedDeviceLeases.get(signal.shellyID);
        if (!lease || (lease.epoch ?? 0) >= (signal.epoch ?? 0)) return;
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTakeoverKickedTotal
        );
        (overrides.disconnect ?? this.ownershipDeps.disconnect)([
            signal.shellyID
        ]);
    }

    startDeviceOwnershipHeartbeat(): void {
        if (this.ownershipHeartbeat) return;
        this.ownershipHeartbeat = setInterval(
            () => void this.heartbeatDeviceRuntimeOwnership(),
            OWNERSHIP_HEARTBEAT_MS
        );
        this.ownershipHeartbeat.unref?.();
    }

    async stopDeviceOwnershipHeartbeat(): Promise<void> {
        if (this.ownershipHeartbeat) clearInterval(this.ownershipHeartbeat);
        this.ownershipHeartbeat = null;
        if (this.ownershipHeartbeatPass) await this.ownershipHeartbeatPass;
        const leases = [...this.fence.ownedDeviceLeases.values()];
        await Promise.all(
            leases.map((lease) => this.releaseDeviceRuntimeOwnership(lease))
        );
    }

    // Enforce: the PostgreSQL hold alone refuses claims. Shadow sets it beside Redis.
    private async acquireIdentityHold(
        shellyIDs: readonly string[],
        token: string,
        ttlMs: number
    ): Promise<boolean> {
        const mode = fenceMode();
        if (mode === 'enforce')
            return DeviceIdentityRuntime.holdIdentityInPostgres(
                shellyIDs,
                token,
                ttlMs
            );
        const held = await deviceIdentityFence.acquire(shellyIDs, token, ttlMs);
        if (held && mode === 'shadow') {
            await DeviceIdentityRuntime.holdIdentityInPostgres(
                shellyIDs,
                token,
                ttlMs
            ).catch(() => false);
        }
        return held;
    }

    private async releaseIdentityHold(
        shellyIDs: readonly string[],
        token: string
    ): Promise<void> {
        const mode = fenceMode();
        if (mode !== 'enforce')
            await deviceIdentityFence.release(shellyIDs, token);
        if (mode === 'off') return;
        await callMethod('device.fn_connection_identity_release', {
            p_ids: [...new Set(shellyIDs)],
            p_token: token
        }).catch(() => undefined);
    }

    async withDeviceIdentityChange<T>(
        oldShellyID: string,
        newShellyID: string,
        operation: () => Promise<T>,
        overrides: Partial<IdentityFenceDeps> = {}
    ): Promise<T> {
        const ids = [oldShellyID, newShellyID];
        const token = (overrides.operationId ?? randomUUID)();
        const acquire =
            overrides.acquire ?? this.acquireIdentityHold.bind(this);
        const release =
            overrides.release ?? this.releaseIdentityHold.bind(this);
        const prepared = await acquire(ids, token, IDENTITY_FENCE_TTL_MS);
        if (!prepared) {
            throw new Error('device identity is already changing');
        }
        try {
            await (
                overrides.prepare ?? this.prepareDeviceIdentityChange.bind(this)
            )(oldShellyID, newShellyID);
            return await operation();
        } finally {
            await release(ids, token);
        }
    }

    async flushDeviceIdentityBuffers(
        overrides: Partial<IdentityFlushDeps> = {}
    ): Promise<void> {
        const deps: IdentityFlushDeps = {
            telemetry: this.messageHandler.flushBeforeDeviceIdentityChange.bind(
                this.messageHandler
            ),
            events: () => connectionDevices.flushDeviceEvents(),
            audit: flushAuditLog,
            ...overrides
        };
        await deps.telemetry();
        await deps.events();
        await deps.audit();
    }

    private runtimeDeps(
        overrides: Partial<IdentityRuntimeDeps>
    ): IdentityRuntimeDeps {
        return {...this.defaultDeps, ...overrides};
    }

    async handleIdentityChangingSignal(
        oldShellyID: string,
        newShellyID: string,
        overrides: Partial<IdentityRuntimeDeps> = {}
    ): Promise<void> {
        const deps = this.runtimeDeps(overrides);
        deps.disconnect([oldShellyID, newShellyID]);
        await Promise.all([
            this.releaseCurrentDeviceRuntimeOwnership(oldShellyID),
            this.releaseCurrentDeviceRuntimeOwnership(newShellyID)
        ]);
        await deps.flush();
    }

    async handlePeerIdentityChangingSignal(
        signal: DeviceSignal,
        overrides: Partial<IdentityRuntimeDeps> = {}
    ): Promise<void> {
        if (
            signal.kind !== 'identity-changing' ||
            !signal.previousShellyID ||
            !signal.operationId
        ) {
            return;
        }
        const deps = this.runtimeDeps(overrides);
        await this.handleIdentityChangingSignal(
            signal.previousShellyID,
            signal.shellyID,
            deps
        );
        await deps.writeAck(
            ackKey(signal.operationId, deps.instanceId()),
            ACK_TTL_SEC
        );
    }

    async prepareDeviceIdentityChange(
        oldShellyID: string,
        newShellyID: string,
        overrides: Partial<IdentityRuntimeDeps> = {}
    ): Promise<void> {
        const deps = this.runtimeDeps(overrides);
        const operationId = deps.operationId();
        const owners = new Set(
            (
                await Promise.all([
                    deps.owner(oldShellyID),
                    deps.owner(newShellyID)
                ])
            ).filter((owner): owner is string => Boolean(owner))
        );
        owners.delete(deps.instanceId());

        await deps.publish({
            kind: 'identity-changing',
            shellyID: newShellyID,
            previousShellyID: oldShellyID,
            operationId
        });
        await this.handleIdentityChangingSignal(oldShellyID, newShellyID, deps);
        await this.waitForOwnerAcks(operationId, owners, deps);
    }

    private async waitForOwnerAcks(
        operationId: string,
        owners: ReadonlySet<string>,
        deps: IdentityRuntimeDeps
    ): Promise<void> {
        if (owners.size === 0) return;
        const pending = new Set(owners);
        const deadline = deps.now() + ACK_TIMEOUT_MS;
        while (pending.size > 0) {
            for (const owner of pending) {
                if (await deps.readAck(ackKey(operationId, owner))) {
                    pending.delete(owner);
                }
            }
            if (pending.size === 0) return;
            if (deps.now() >= deadline) {
                throw new Error(
                    `device identity change was not acknowledged by owner(s): ${[
                        ...pending
                    ].join(', ')}`
                );
            }
            await deps.sleep(ACK_POLL_MS);
        }
    }

    private static async claimEpochInPostgres(
        lease: DeviceRuntimeOwnershipLease,
        proven: boolean
    ): Promise<EpochClaimResult> {
        const result = (await callMethod('device.fn_connection_claim', {
            p_ids: [lease.shellyID],
            p_owner: lease.ownerId,
            p_leases: [lease.leaseId],
            p_proven: [proven],
            p_modes: [proven ? 'takeover' : 'if_free'],
            p_stale_ms: DeviceIdentityRuntime.EPOCH_STALE_MS
        })) as {rows?: Record<string, unknown>[]};
        const row = result.rows?.[0];
        if (!row) throw new Error('connection claim returned no row');
        return {
            claimed: row.claimed === true,
            epoch: Number(row.epoch),
            previousOwner: (row.previous_owner as string | null) ?? null,
            reason: (row.reason as string | null) ?? null
        };
    }

    private static async releaseEpochsInPostgres(
        leases: readonly DeviceRuntimeOwnershipLease[]
    ): Promise<void> {
        const claimed = leases.filter((lease) => lease.epoch !== undefined);
        if (claimed.length === 0) return;
        await callMethod('device.fn_connection_release', {
            p_ids: claimed.map((lease) => lease.shellyID),
            p_leases: claimed.map((lease) => lease.leaseId)
        });
    }

    private static async restoreEpochInPostgres(
        newcomer: DeviceRuntimeOwnershipLease,
        incumbent: DeviceRuntimeOwnershipLease
    ): Promise<number | null> {
        const result = (await callMethod('device.fn_connection_restore', {
            p_id: newcomer.shellyID,
            p_from_lease: newcomer.leaseId,
            p_to_lease: incumbent.leaseId,
            p_owner: incumbent.ownerId
        })) as {rows?: Record<string, unknown>[]};
        const epoch = extractScalar(result.rows);
        return epoch === null || epoch === undefined ? null : Number(epoch);
    }

    private static async databaseAnswers(): Promise<boolean> {
        try {
            await queryRows('SELECT 1');
            return true;
        } catch {
            return false;
        }
    }

    private static async holdIdentityInPostgres(
        shellyIDs: readonly string[],
        token: string,
        ttlMs: number
    ): Promise<boolean> {
        return extractScalarBoolean(
            await callMethod('device.fn_connection_identity_hold', {
                p_ids: [...new Set(shellyIDs)],
                p_token: token,
                p_ttl_ms: ttlMs
            })
        );
    }
}
