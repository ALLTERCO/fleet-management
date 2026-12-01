import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    ACCESS_CONTROL,
    admitBatch,
    allowAccessControl,
    denyAccessControl,
    getDeniedDevices,
    getPendingDevices,
    accessControl as postgresAccessControl,
    store as postgresStore
} from '@platform/database/PostgresProvider';
import {runAsBackgroundDbWork} from '@platform/database/services/databaseDbWorkPriority.service';
import {withPostgresTransaction} from '@platform/database/services/databasePostgresTxEntry.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {TimeoutError, withTimeout} from '@platform/shared/services/withTimeout';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {DeviceTrustCache} from '../deviceIngress/deviceTrustCache';
import {IngressTrace} from '../deviceIngress/ingressTrace';
import {
    finalizePendingAdmission as defaultFinalize,
    reservePendingAdmission as defaultReserve
} from '../discovery/pendingAdmissionRepo';
import {connectionDevices} from '../ports/devices.slot';
import {BoundedPendingMap} from './BoundedPendingMap';
import {gatelessDeviceOrg, operatorOwnsGatelessOrg} from './defaultOrg';
import {ReconnectLimiter} from './ReconnectLimiter';
import {
    claimPending,
    dropPending,
    getPending,
    markRejected,
    restoreClaimedPending
} from './redisWaitingStore';
import {sanitizePendingPayload, withResolvedDeviceModel} from './sanitize';

import type * as postgres from '@platform/database/PostgresProvider';
import type {WaitingEntry} from '@platform/redis/ports';
import type {AutoAdmitBindResult} from '../../types/discovery/deviceConnectionAutoAdmitFinalize.types';
import type {
    AcceptChunkHook,
    AdmissionResult,
    AutoAdmitSeam,
    ClaimApproveResult,
    RestoreSeam
} from '../../types/WaitingRoom/deviceConnectionWaitingRoom.types';
import type {
    AddDeviceInput,
    AdmissionIntent,
    ApproveCallback,
    PendingEntry
} from '../../types/WaitingRoom/types';

// Bind runs before approve so Shelly.Connect sees the org link; audit after intent
interface AutoAdmitHooks {
    preApproveBind: (
        shellyID: string,
        intent: AdmissionIntent
    ) => Promise<AutoAdmitBindResult>;
    postFinalizeAudit: (shellyID: string, intent: AdmissionIntent) => void;
}

type WaitingRoomStore = Pick<
    typeof postgres,
    | 'ACCESS_CONTROL'
    | 'accessControl'
    | 'admitBatch'
    | 'allowAccessControl'
    | 'denyAccessControl'
    | 'getPendingDevices'
    | 'getDeniedDevices'
    | 'store'
>;

interface AdmissionPolicy {
    allowStoredDecision: boolean;
    allowAutoAdmit: boolean;
}

// fn_admit_batch returns unflipped rows too; ALLOWED counts only if access landed ALLOWED
function isGenuineAdmit(record: AdmitRecord, accessControl: number): boolean {
    if (accessControl !== ACCESS_CONTROL.ALLOWED) return true;
    return record.control_access === ACCESS_CONTROL.ALLOWED;
}

type AdmitRecord = postgres.get_resp_t;

function acceptChunkSize(): number {
    return tuning.waitingRoom.acceptChunkSize;
}

function chunkIds(ids: string[], size: number): string[][] {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += size) {
        chunks.push(ids.slice(i, i + size));
    }
    return chunks;
}

interface DenyImplInput {
    organizationId: string | undefined;
    externalIds: string[];
    username: string | undefined;
    kind: 'deny' | 'quarantine';
}

/** What WaitingRoom offers its takers. */
interface WaitingRoomContract
    extends Pick<
        WaitingRoom,
        | 'setAutoAdmitSeamForTests'
        | 'setAutoAdmitHooks'
        | 'setStoreForTests'
        | 'setNotifierForTests'
        | 'addDevice'
        | 'admitOrQueueDevice'
        | 'queueDevice'
        | 'countPendingDevices'
        | 'dropPendingDevice'
        | 'approveDevice'
        | 'approveDevicesBatch'
        | 'approveDevicesByExternalIds'
        | 'claimAndApproveByExternalIds'
        | 'pendingDeviceOrganizations'
        | 'holdsDeviceSocket'
        | 'enforceStoredAccess'
        | 'quarantineDevicesByExternalIds'
        | 'denyDevicesByExternalIds'
        | 'denyDevice'
        | 'getDenied'
        | 'stop'
    > {}

@Injectable()
export class WaitingRoom implements WaitingRoomContract {
    private static readonly POSTGRES_WAITING_ROOM_STORE: WaitingRoomStore = {
        ACCESS_CONTROL,
        accessControl: postgresAccessControl,
        admitBatch,
        allowAccessControl,
        denyAccessControl,
        getPendingDevices,
        getDeniedDevices,
        store: postgresStore
    };

    // Mirrors the real wrapper: hooks fire after the synthetic commit, not if the body throws
    private static readonly TX_PASSTHROUGH: typeof withPostgresTransaction =
        async (fn) => {
            const hooks: Array<() => void | Promise<void>> = [];
            const result = await fn(0, {
                txId: 0,
                onCommit: (cb) => hooks.push(cb)
            });
            for (const hook of hooks) await hook();
            return result;
        };

    private readonly logger = getLogger('WaitingRoom');

    private autoAdmitSeam: AutoAdmitSeam | null = null;

    private activeAutoAdmitToken: symbol | null = null;

    private autoAdmitHooks: AutoAdmitHooks | null = null;

    private waitingRoomStore: WaitingRoomStore =
        WaitingRoom.POSTGRES_WAITING_ROOM_STORE;

    private waitingRoomNotifier = this.notifyWaitingRoomFromEvents.bind(this);

    private _waitingRoomTx: typeof withPostgresTransaction =
        withPostgresTransaction;

    private activeStoreToken: symbol | null = null;

    private activeNotifierToken: symbol | null = null;

    // Per-process socket handles only; the Redis store is canonical, TTL/LRU backstops leaks
    private readonly pendingDevices = new BoundedPendingMap({
        max: tuning.waitingRoom.max,
        ttlMs: tuning.waitingRoom.ttlMs,
        sweepMs: tuning.waitingRoom.sweepMs,
        onEvict: (shellyID, reason) => {
            this.recorder.incrementLabeledCounter('waiting_room_evicted', {
                reason
            });
            this.logAudit((audit) =>
                audit.logWaitingRoomEvict(shellyID, reason)
            );
            this.logger.warn(
                'Waiting Room evicted pending device shellyID=%s reason=%s pending=%d max=%d ttlMs=%d',
                shellyID,
                reason,
                this.pendingDevices.size(),
                tuning.waitingRoom.max,
                tuning.waitingRoom.ttlMs
            );
            this.debouncedNotifyWaitingRoom();
        }
    });

    private readonly reconnectLimiter = new ReconnectLimiter({
        maxKeys: tuning.waitingRoom.reconnectKeyMax,
        windowMs: tuning.waitingRoom.reconnectWindowMs,
        maxPerWindow: tuning.waitingRoom.reconnectMaxPerWindow,
        blockMs: tuning.waitingRoom.reconnectBlockMs
    });

    // Debounce waiting_room_updated during connection storms.
    private wrNotifyTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly trustCache: DeviceTrustCache,
        private readonly ingressTrace: IngressTrace,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.trustCache.setPeerAccessChangeHandler((shellyID) => {
            void this.enforcePeerAccessChange(shellyID).catch((err) =>
                this.logger.warn(
                    'peer access change for %s not enforced',
                    shellyID,
                    {err}
                )
            );
        });
        this.recorder.registerModule('waitingRoom', {
            stats: () => ({
                pendingDevices: this.pendingDevices.size(),
                reconnectLimiterKeys: this.reconnectLimiter.size()
            }),
            topology: {
                role: 'transform',
                cluster: 'ingest',
                zone: 'device_admission',
                upstreams: ['devices'],
                downstreams: ['deviceInit'],
                label: 'Waiting Room',
                description: 'Pending device approvals',
                route: '/monitoring/device-ingest'
            }
        });
    }

    setAutoAdmitSeamForTests(seam: AutoAdmitSeam): RestoreSeam {
        this.assertNoActiveAutoAdmitSeam();
        const myToken = Symbol('autoAdmitSeam');
        this.activeAutoAdmitToken = myToken;
        this.autoAdmitSeam = seam;
        return WaitingRoom.makeSingleUseRestore(() => {
            if (this.activeAutoAdmitToken !== myToken) return;
            this.autoAdmitSeam = null;
            this.activeAutoAdmitToken = null;
        });
    }

    private assertNoActiveAutoAdmitSeam(): void {
        if (this.autoAdmitSeam) {
            throw new Error(
                'WaitingRoom auto-admit seam already installed — previous test forgot its restore handle'
            );
        }
    }

    private getAutoAdmitSeam(): AutoAdmitSeam {
        if (this.autoAdmitSeam) return this.autoAdmitSeam;
        return {
            reserve: async (shellyID) => {
                const row = await defaultReserve(
                    shellyID,
                    tuning.ws.admissionReserveGraceSeconds
                );
                if (!row) return null;
                return {
                    organization_id: row.organization_id,
                    group_id: row.group_id
                };
            },
            finalize: defaultFinalize
        };
    }

    setAutoAdmitHooks(hooks: AutoAdmitHooks | null): void {
        this.autoAdmitHooks = hooks;
    }

    private async tryAutoAdmit(
        shellyID: string,
        onApprove: ApproveCallback
    ): Promise<boolean> {
        const intent = await this.reserveIntentSafe(shellyID);
        if (!intent) return false;
        this.logger.info(
            'auto-admit shellyID=%s org=%s (Discovery intent)',
            shellyID,
            intent.organization_id
        );
        const bound = await this.runPreApproveBindSafe(shellyID, intent);
        if (bound !== 'bound') return false;
        const approveOk = await this.runApproveSafe(
            shellyID,
            onApprove,
            intent
        );
        if (!approveOk) return false;
        const consumed = await this.finalizeIntentSafe(shellyID, intent);
        if (!consumed) return false;
        this.runPostFinalizeAuditSafe(shellyID, intent);
        return true;
    }

    private async reserveIntentSafe(
        shellyID: string
    ): Promise<AdmissionIntent | null> {
        try {
            return await this.getAutoAdmitSeam().reserve(shellyID);
        } catch (err) {
            this.logger.warn(
                'auto-admit reserve failed for %s — falling through to queue',
                shellyID,
                {err}
            );
            return null;
        }
    }

    private async runApproveSafe(
        shellyID: string,
        onApprove: ApproveCallback,
        intent: AdmissionIntent
    ): Promise<boolean> {
        try {
            await onApprove(intent);
            return true;
        } catch (err) {
            this.logger.warn(
                'auto-admit approve threw for %s — leaving intent for next reconnect',
                shellyID,
                {err}
            );
            return false;
        }
    }

    // Absorbs slot-rejection rejections from non-awaited approves; runs as background
    private fireOnApproveSafe(
        onApprove: ApproveCallback,
        shellyID: string
    ): void {
        void runAsBackgroundDbWork(async () => onApprove()).catch((err) => {
            this.logger.warn('onApprove rejected for %s', shellyID, {err});
        });
    }

    private async runPreApproveBindSafe(
        shellyID: string,
        intent: AdmissionIntent
    ): Promise<AutoAdmitBindResult> {
        if (!this.autoAdmitHooks) return 'bound';
        try {
            return await this.autoAdmitHooks.preApproveBind(shellyID, intent);
        } catch (err) {
            this.logger.warn(
                'auto-admit pre-approve bind failed for %s — leaving intent for next reconnect',
                shellyID,
                {err}
            );
            return 'failed';
        }
    }

    private async finalizeIntentSafe(
        shellyID: string,
        intent: AdmissionIntent
    ): Promise<boolean> {
        try {
            return await this.getAutoAdmitSeam().finalize(
                shellyID,
                intent.organization_id
            );
        } catch (err) {
            this.logger.warn(
                'auto-admit finalize failed for %s (approve already ran)',
                shellyID,
                {err}
            );
            return false;
        }
    }

    private runPostFinalizeAuditSafe(
        shellyID: string,
        intent: AdmissionIntent
    ): void {
        if (!this.autoAdmitHooks) return;
        try {
            this.autoAdmitHooks.postFinalizeAudit(shellyID, intent);
        } catch (err) {
            this.logger.warn('auto-admit audit hook failed for %s', shellyID, {
                err
            });
        }
    }

    setStoreForTests(overrides: Partial<WaitingRoomStore>): RestoreSeam {
        this.assertNoActiveStoreOverride();
        const myToken = Symbol('storeOverride');
        this.activeStoreToken = myToken;
        this.waitingRoomStore = {
            ...WaitingRoom.POSTGRES_WAITING_ROOM_STORE,
            ...overrides
        };
        this._waitingRoomTx = WaitingRoom.TX_PASSTHROUGH;
        return WaitingRoom.makeSingleUseRestore(() => {
            if (this.activeStoreToken !== myToken) return;
            this.waitingRoomStore = WaitingRoom.POSTGRES_WAITING_ROOM_STORE;
            this._waitingRoomTx = withPostgresTransaction;
            this.activeStoreToken = null;
        });
    }

    private assertNoActiveStoreOverride(): void {
        if (this.activeStoreToken !== null) {
            throw new Error(
                'WaitingRoom store override already installed — previous test forgot its restore handle'
            );
        }
    }

    setNotifierForTests(notifier: () => void): RestoreSeam {
        this.assertNoActiveNotifierOverride();
        const myToken = Symbol('notifierOverride');
        this.activeNotifierToken = myToken;
        this.waitingRoomNotifier = notifier;
        return WaitingRoom.makeSingleUseRestore(() => {
            if (this.activeNotifierToken !== myToken) return;
            this.waitingRoomNotifier =
                this.notifyWaitingRoomFromEvents.bind(this);
            this.activeNotifierToken = null;
        });
    }

    private assertNoActiveNotifierOverride(): void {
        if (this.activeNotifierToken !== null) {
            throw new Error(
                'WaitingRoom notifier override already installed — previous test forgot its restore handle'
            );
        }
    }

    private logAudit(
        action: (
            audit: typeof import('@modules/audit/public/audit.bridge')
        ) => void
    ) {
        // Audit failures must be loud; a silent warn hides a missing row until incident review
        void import('../../../../audit/public/audit.bridge.js')
            .then(action)
            .catch((error) =>
                this.logger.error('Waiting Room audit failed', {err: error})
            );
    }

    private notifyWaitingRoomFromEvents() {
        // A dropped notification leaves clients missing updates untraced; error level for monitors
        void Promise.resolve()
            .then(() =>
                connectionDevices.notifyComponentEvent(
                    'device',
                    'waiting_room_updated'
                )
            )
            .catch((error) =>
                this.logger.error('Waiting Room notification failed', {
                    err: error
                })
            );
    }

    private debouncedNotifyWaitingRoom() {
        if (this.wrNotifyTimer) return;
        this.wrNotifyTimer = setTimeout(() => {
            this.wrNotifyTimer = null;
            this.waitingRoomNotifier();
        }, tuning.waitingRoom.notifyDebounceMs);
        this.wrNotifyTimer.unref?.();
    }

    async addDevice(
        shellyID: string,
        onApprove: ApproveCallback,
        onDeny: () => void,
        onEvict: () => void,
        onQuarantine: () => void
    ): Promise<AdmissionResult> {
        return this.admitOrQueueDevice({
            shellyID,
            onApprove,
            onDeny,
            onEvict,
            onQuarantine
        });
    }

    // A stored decision or auto-admit first, otherwise the Waiting Room.
    async admitOrQueueDevice(input: AddDeviceInput): Promise<AdmissionResult> {
        return this.addDeviceWithPolicy(input, {
            allowStoredDecision: true,
            allowAutoAdmit: true
        });
    }

    async queueDevice(input: AddDeviceInput): Promise<AdmissionResult> {
        return this.addDeviceWithPolicy(input, {
            allowStoredDecision: false,
            allowAutoAdmit: false
        });
    }

    private async addDeviceWithPolicy(
        input: AddDeviceInput,
        policy: AdmissionPolicy
    ): Promise<AdmissionResult> {
        if (policy.allowStoredDecision) {
            let accessControl: number;
            try {
                accessControl = await this.readAccessControl(input.shellyID);
            } catch (error) {
                if (error instanceof TimeoutError) {
                    this.recorder.incrementCounter(
                        CONN_METRIC.waitingRoomConfigTimeouts
                    );
                }
                this.logger.error(
                    'Failed to check access control for %s',
                    input.shellyID,
                    {err: error}
                );
                return {
                    status: 'rate_limited',
                    retryAfterMs: tuning.waitingRoom.reconnectBlockMs
                };
            }
            const decision = await this.applyStoredDecision(
                input,
                accessControl
            );
            if (decision) return decision;
        }

        if (policy.allowAutoAdmit) {
            const autoAdmitted = await this.tryAutoAdmit(
                input.shellyID,
                input.onApprove
            );
            if (autoAdmitted) {
                this.reconnectLimiter.clear(input.shellyID);
                return {status: 'approved'};
            }
        }

        return this.queuePendingDevice(input);
    }

    private readAccessControl(shellyID: string): Promise<number> {
        return this.trustCache.readAccessControlCached(
            shellyID,
            this.readAccessControlFromDb.bind(this)
        );
    }

    private async readAccessControlFromDb(shellyID: string): Promise<number> {
        const ms = tuning.waitingRoom.configTimeoutMs;
        const row =
            ms > 0
                ? await withTimeout(
                      () => this.waitingRoomStore.accessControl(shellyID),
                      ms,
                      'waitingRoom.accessControl'
                  )
                : await this.waitingRoomStore.accessControl(shellyID);
        return row?.control_access || Number.NaN;
    }

    private async applyStoredDecision(
        input: AddDeviceInput,
        accessControl: number
    ): Promise<AdmissionResult | null> {
        if (!Number.isFinite(accessControl)) return null;

        if (accessControl === this.waitingRoomStore.ACCESS_CONTROL.DENIED) {
            this.reconnectLimiter.clear(input.shellyID);
            input.onDeny();
            return {status: 'denied'};
        }

        if (accessControl !== this.waitingRoomStore.ACCESS_CONTROL.ALLOWED) {
            return null;
        }

        // Stored ALLOWED means try to admit; the limiter blocks devices whose admit keeps failing
        const gate = this.reconnectLimiter.check(input.shellyID);
        if (!gate.allowed) {
            this.recorder.incrementCounter(
                CONN_METRIC.waitingRoomReconnectLimited
            );
            this.logger.debug(
                'stored-approval blocked for %s — backing off %dms',
                input.shellyID,
                gate.retryAfterMs
            );
            return {status: 'rate_limited', retryAfterMs: gate.retryAfterMs};
        }

        const admitted = await this.runStoredApproveSafe(
            input.shellyID,
            input.onApprove
        );
        if (admitted) {
            this.reconnectLimiter.clear(input.shellyID);
            this.logger.debug('stored-approval admitted %s', input.shellyID);
            return {status: 'approved'};
        }
        return {
            status: 'rate_limited',
            retryAfterMs: tuning.waitingRoom.reconnectBlockMs
        };
    }

    private async runStoredApproveSafe(
        shellyID: string,
        onApprove: ApproveCallback
    ): Promise<boolean> {
        try {
            await onApprove();
            return true;
        } catch (err) {
            // Counter carries the volume; per-device detail is debug so a storm doesn't flood logs
            this.recorder.incrementCounter(
                CONN_METRIC.waitingRoomStoredAdmitFailed
            );
            this.logger.debug(
                'stored-approval admit failed for %s — backing off',
                shellyID,
                {err}
            );
            return false;
        }
    }

    private queuePendingDevice(input: AddDeviceInput): AdmissionResult {
        const reconnectDecision = this.reconnectLimiter.check(input.shellyID);
        if (!reconnectDecision.allowed) {
            this.recorder.incrementCounter(
                CONN_METRIC.waitingRoomReconnectLimited
            );
            this.logger.warn(
                'Waiting Room throttled reconnect shellyID=%s retryAfterMs=%d',
                input.shellyID,
                reconnectDecision.retryAfterMs
            );
            return {
                status: 'rate_limited',
                retryAfterMs: reconnectDecision.retryAfterMs
            };
        }

        this.pendingDevices.set(input.shellyID, {
            onApprove: input.onApprove,
            onDeny: input.onDeny,
            onEvict: input.onEvict,
            onQuarantine: input.onQuarantine,
            organizationId: input.organizationId ?? null,
            touchedAt: Date.now()
        });
        this.debouncedNotifyWaitingRoom();

        return {status: 'queued'};
    }

    countPendingDevices(): number {
        return this.pendingDevices.size();
    }

    dropPendingDevice(shellyID: string): boolean {
        const dropped = this.pendingDevices.delete(shellyID);
        if (dropped) this.debouncedNotifyWaitingRoom();
        return dropped;
    }

    // Resolve the device, drop its cached trust, take the live handle; null if row gone
    private async takeDecidedDevice(
        id: number
    ): Promise<{externalId: string; device: PendingEntry | undefined} | null> {
        const dd = await this.waitingRoomStore.accessControl(undefined, id);
        if (!dd) return null;
        await this.trustCache.invalidateAccessControl(dd.external_id);
        return {
            externalId: dd.external_id,
            device: this.pendingDevices.take(dd.external_id)
        };
    }

    async approveDevice(id: number, username?: string) {
        await this.waitingRoomStore.allowAccessControl(id);
        const taken = await this.takeDecidedDevice(id);
        if (!taken) return false;
        const {externalId, device} = taken;
        if (device) {
            this.reconnectLimiter.clear(externalId);
            this.fireOnApproveSafe(device.onApprove, externalId);
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomApproved);
            this.logAudit((audit) => audit.logDeviceAdd(externalId, username));
        }
        return !!device;
    }

    /** Fires onApprove callbacks for all records; pure in-memory, DB ops happen in the caller */
    approveDevicesBatch(records: postgres.get_resp_t[], username?: string) {
        for (const rec of records) {
            const device = this.pendingDevices.take(rec.external_id);
            if (device) {
                this.reconnectLimiter.clear(rec.external_id);
                this.fireOnApproveSafe(device.onApprove, rec.external_id);
                this.recorder.incrementCounter(CONN_METRIC.waitingRoomApproved);
                this.logAudit((audit) =>
                    audit.logDeviceAdd(rec.external_id, username)
                );
            }
        }
        this.debouncedNotifyWaitingRoom();
    }

    async approveDevicesByExternalIds(
        externalIds: string[],
        username?: string,
        beforeApprove?: (record: postgres.get_resp_t) => Promise<void>,
        organizationId?: string
    ) {
        const success: string[] = [];
        const error: string[] = [];
        const records: postgres.get_resp_t[] = [];

        const {admissions, unknown} = this.collectAdmissionsForApprove(
            externalIds,
            organizationId
        );
        // A denied device is dropped on every reconnect; operators accept it from its stored row
        const denied = organizationId
            ? await this.collectDeniedForApprove(unknown)
            : [];
        const revived = new Set(denied.map((a) => a.externalId));
        error.push(...unknown.filter((id) => !revived.has(id)));
        admissions.push(...denied);
        if (admissions.length === 0) {
            this.debouncedNotifyWaitingRoom();
            return {success, error, records};
        }

        // external_id is global; ALLOWED with a null org could hit another org's row, so refuse
        if (!organizationId) {
            this.logger.error(
                'approveDevicesByExternalIds called without an organization for %d device(s) — refusing',
                admissions.length
            );
            for (const a of admissions) error.push(a.externalId);
            this.debouncedNotifyWaitingRoom();
            return {success, error, records};
        }

        const admittedByExtId = await this.runAdmissionBatch(
            admissions,
            ACCESS_CONTROL.ALLOWED,
            'approve',
            organizationId
        );
        if (!admittedByExtId) {
            for (const a of admissions) error.push(a.externalId);
            this.debouncedNotifyWaitingRoom();
            return {success, error, records};
        }

        const admitted: Array<{shellyID: string; record: postgres.get_resp_t}> =
            [];
        for (const {externalId: shellyID} of admissions) {
            const record = admittedByExtId.get(shellyID);
            if (!record) {
                error.push(shellyID);
                continue;
            }
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomApproved);
            this.logAudit((audit) => audit.logDeviceAdd(shellyID, username));
            success.push(shellyID);
            records.push(record);
            admitted.push({shellyID, record});
        }
        // One round per batch; the fallback must drop the store entry or it lists until TTL
        await Promise.all(
            admitted.map(async ({shellyID}) => {
                await this.trustCache.invalidateAccessControl(shellyID);
                await this.dropStoreEntrySafe(shellyID, organizationId);
            })
        );
        for (const {shellyID, record} of admitted) {
            await this.fireApproveSideEffects(shellyID, record, beforeApprove);
        }
        this.debouncedNotifyWaitingRoom();
        return {success, error, records};
    }

    private async dropStoreEntrySafe(
        shellyID: string,
        organizationId?: string
    ): Promise<void> {
        try {
            if (organizationId) {
                await WaitingRoom.onOperatorAndLegacyOrg(
                    organizationId,
                    shellyID,
                    dropPending
                );
                return;
            }
            const defaultOrg = gatelessDeviceOrg();
            if (defaultOrg) await dropPending(defaultOrg, shellyID);
        } catch (err) {
            this.logger.warn(
                'Approved %s but could not drop its waiting-room entry',
                shellyID,
                {err}
            );
        }
    }

    // An entry filed under another organization stays there; only the claim path moves it.
    private collectAdmissionsForApprove(
        externalIds: string[],
        organizationId: string | undefined
    ) {
        const admissions: Array<{externalId: string; jdoc: unknown}> = [];
        const unknown: string[] = [];
        for (const shellyID of externalIds) {
            const pending = this.pendingDevices.get(shellyID);
            if (
                !pending ||
                (pending.organizationId !== null &&
                    pending.organizationId !== organizationId)
            ) {
                unknown.push(shellyID);
                continue;
            }
            // The map proves the device is live; its full status arrives on connect.
            admissions.push({externalId: shellyID, jdoc: {shellyID}});
        }
        return {admissions, unknown};
    }

    // Only a stored DENIED row may be revived; an unknown id must not insert a device
    private async collectDeniedForApprove(
        externalIds: string[]
    ): Promise<Array<{externalId: string; jdoc: undefined}>> {
        const denied: Array<{externalId: string; jdoc: undefined}> = [];
        for (const shellyID of externalIds) {
            const row = await this.waitingRoomStore.accessControl(
                shellyID,
                undefined,
                ACCESS_CONTROL.DENIED
            );
            if (row) denied.push({externalId: shellyID, jdoc: undefined});
        }
        return denied;
    }

    // Keyed by external_id, null on batch failure; cross-org or unflipped rows are failures
    private async runAdmissionBatch(
        admissions: Array<{externalId: string; jdoc?: unknown}>,
        accessControl:
            | typeof postgres.ACCESS_CONTROL.ALLOWED
            | typeof postgres.ACCESS_CONTROL.DENIED,
        label: string,
        organizationId: string | null
    ): Promise<Map<string, postgres.get_resp_t> | null> {
        const startMs = performance.now();
        try {
            // A decision may revive a DENIED row, but only an accept creates one
            const admitted = await this.waitingRoomStore.admitBatch(
                admissions,
                accessControl,
                organizationId,
                true,
                accessControl === ACCESS_CONTROL.ALLOWED
            );
            const elapsed = performance.now() - startMs;
            this.recorder.recordDbTiming(`waitingroom.admit.${label}`, elapsed);
            this.logger.debug(
                'waiting-room admit label=%s org=%s access=%d requested=%d returned=%d ms=%d',
                label,
                organizationId ?? '<none>',
                accessControl,
                admissions.length,
                admitted.length,
                Math.round(elapsed)
            );
            const admittedByExtId = new Map(
                admitted
                    .filter((r) => r.external_id)
                    .filter((r) => isGenuineAdmit(r, accessControl))
                    .map((r) => [r.external_id as string, r])
            );
            if (accessControl === ACCESS_CONTROL.ALLOWED && organizationId) {
                connectionDevices.bindDevicesToOrganization(
                    [...admittedByExtId.keys()],
                    organizationId
                );
            }
            return admittedByExtId;
        } catch (err) {
            const elapsed = performance.now() - startMs;
            this.recorder.recordDbTiming(`waitingroom.admit.${label}`, elapsed);
            // A whole-batch failure (incl. allowed-needs-org) is an error; every device counts failed
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomAdmitFailed);
            this.logger.error(
                'Batch %s failed for %d devices',
                label,
                admissions.length,
                {err}
            );
            return null;
        }
    }

    // DB already ALLOWED. Hook errors must not roll back metric/audit/success.
    private async fireApproveSideEffects(
        shellyID: string,
        record: postgres.get_resp_t,
        beforeApprove?: (record: postgres.get_resp_t) => Promise<void>
    ): Promise<void> {
        try {
            if (beforeApprove) await beforeApprove(record);
            const device = this.pendingDevices.take(shellyID);
            if (device) {
                this.reconnectLimiter.clear(shellyID);
                this.fireOnApproveSafe(device.onApprove, shellyID);
                // DB admit landed; a live socket registers now, else only on its next report
                this.ingressTrace.ingressStage(
                    shellyID,
                    'accept',
                    'live socket \u{2014} registering now'
                );
            } else {
                this.ingressTrace.ingressStage(
                    shellyID,
                    'accept',
                    'no live socket — registers on next report'
                );
            }
        } catch (err) {
            this.logger.warn(
                'Post-approve side effects failed for %s (DB already ALLOWED)',
                shellyID,
                {err}
            );
        }
    }

    // Atomic claim wins once; chunking lives only here, onChunk drives progress and cancel
    async claimAndApproveByExternalIds(
        organizationId: string,
        externalIds: string[],
        username?: string,
        beforeApprove?: (record: postgres.get_resp_t) => Promise<void>,
        onChunk?: AcceptChunkHook
    ): Promise<ClaimApproveResult> {
        const result: ClaimApproveResult = {
            success: [],
            error: [],
            records: []
        };
        const chunks = chunkIds(externalIds, acceptChunkSize());
        const waveSize = tuning.waitingRoom.acceptConcurrency;
        // Chunks bound each DB write; waves run concurrently; cancel skips the next wave
        let canceled = false;
        for (let i = 0; i < chunks.length && !canceled; i += waveSize) {
            const wave = chunks.slice(i, i + waveSize);
            const waveStart = performance.now();
            const settled = await Promise.allSettled(
                wave.map((chunk) =>
                    this.claimAndApproveChunk(
                        organizationId,
                        chunk,
                        username,
                        beforeApprove
                    )
                )
            );
            for (let j = 0; j < settled.length; j++) {
                const outcome = settled[j];
                if (outcome.status === 'rejected') {
                    // Whole chunk failed — report its devices as errors so the UI restores them.
                    this.logger.error(
                        'Bulk accept chunk failed (%d devices): %s',
                        wave[j].length,
                        outcome.reason
                    );
                    result.error.push(...wave[j]);
                    continue;
                }
                const part = outcome.value;
                result.success.push(...part.success);
                result.error.push(...part.error);
                result.records.push(...part.records);
                if (
                    onChunk &&
                    !(await onChunk({
                        accepted: part.success.length,
                        failed: part.error
                    }))
                ) {
                    canceled = true;
                }
            }
            this.logger.debug(
                'waiting-room accept wave org=%s wave=%d chunks=%d ids=%d ms=%d canceled=%s',
                organizationId,
                Math.floor(i / waveSize) + 1,
                wave.length,
                wave.reduce((sum, chunk) => sum + chunk.length, 0),
                Math.round(performance.now() - waveStart),
                canceled
            );
        }
        return result;
    }

    private async claimAndApproveChunk(
        organizationId: string,
        externalIds: string[],
        username?: string,
        beforeApprove?: (record: postgres.get_resp_t) => Promise<void>
    ): Promise<ClaimApproveResult> {
        const claimStart = performance.now();
        const claims = await this.claimPendingEntries(
            organizationId,
            externalIds
        );
        const claimMs = performance.now() - claimStart;
        const fallbackIds = externalIds.filter((id) => !claims.has(id));

        const approveStart = performance.now();
        const claimed = await this.approveClaimedEntries(
            organizationId,
            [...claims.values()],
            username,
            beforeApprove
        );
        const approveMs = performance.now() - approveStart;

        const fallbackStart = performance.now();
        const fallback =
            fallbackIds.length > 0
                ? await this.approveDevicesByExternalIds(
                      fallbackIds,
                      username,
                      beforeApprove,
                      organizationId
                  )
                : {success: [], error: [], records: []};
        const fallbackMs = performance.now() - fallbackStart;

        this.recorder.recordRpcTiming('waitingroom.accept.claim', claimMs);
        this.recorder.recordRpcTiming(
            'waitingroom.accept.claimed_admit',
            approveMs
        );
        this.recorder.recordRpcTiming(
            'waitingroom.accept.fallback_admit',
            fallbackMs
        );
        this.logger.debug(
            'waiting-room accept chunk org=%s ids=%d claimed=%d fallback=%d success=%d error=%d claimMs=%d claimedMs=%d fallbackMs=%d',
            organizationId,
            externalIds.length,
            claims.size,
            fallbackIds.length,
            claimed.success.length + fallback.success.length,
            claimed.error.length + fallback.error.length,
            Math.round(claimMs),
            Math.round(approveMs),
            Math.round(fallbackMs)
        );

        return {
            success: [...claimed.success, ...fallback.success],
            error: [...claimed.error, ...fallback.error],
            records: [...claimed.records, ...fallback.records]
        };
    }

    private async claimPendingEntries(
        organizationId: string,
        externalIds: string[]
    ): Promise<Map<string, WaitingEntry>> {
        const claimed = new Map<string, WaitingEntry>();
        const results = await Promise.all(
            externalIds.map(async (shellyID) => ({
                shellyID,
                entry: await this.claimPendingSafe(organizationId, shellyID)
            }))
        );
        for (const {shellyID, entry} of results) {
            if (entry) claimed.set(shellyID, entry);
        }
        return claimed;
    }

    private async claimPendingSafe(
        organizationId: string,
        shellyID: string
    ): Promise<WaitingEntry | null> {
        try {
            const claimed = await claimPending(organizationId, shellyID);
            if (claimed) return claimed;
            return await WaitingRoom.claimLegacyDefaultOrg(
                organizationId,
                shellyID
            );
        } catch (err) {
            this.logger.warn('Store claim failed for %s', shellyID, {err});
            return null;
        }
    }

    private async approveClaimedEntries(
        organizationId: string,
        entries: WaitingEntry[],
        username?: string,
        beforeApprove?: (record: postgres.get_resp_t) => Promise<void>
    ): Promise<ClaimApproveResult> {
        const success: string[] = [];
        const error: string[] = [];
        const records: postgres.get_resp_t[] = [];
        if (entries.length === 0) return {success, error, records};

        const admissions = entries.map((entry) => ({
            externalId: entry.shellyID,
            jdoc: {shellyID: entry.shellyID, status: entry.jdoc}
        }));
        const admittedByExtId = await this.runAdmissionBatch(
            admissions,
            ACCESS_CONTROL.ALLOWED,
            'claim-approve',
            organizationId
        );
        if (!admittedByExtId) {
            // Claim already removed them; admit failed, so put them back.
            await this.restoreClaimedEntries(entries);
            for (const entry of entries) error.push(entry.shellyID);
            this.debouncedNotifyWaitingRoom();
            return {success, error, records};
        }

        const failed: WaitingEntry[] = [];
        const admitted: Array<{
            entry: WaitingEntry;
            record: postgres.get_resp_t;
        }> = [];
        for (const entry of entries) {
            const record = admittedByExtId.get(entry.shellyID);
            if (!record) {
                failed.push(entry);
                error.push(entry.shellyID);
                continue;
            }
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomApproved);
            this.logAudit((audit) =>
                audit.logDeviceAdd(entry.shellyID, username)
            );
            success.push(entry.shellyID);
            records.push(record);
            admitted.push({entry, record});
        }
        // Drop cached PENDING so a fast reconnect auto-admits; one round per chunk
        await Promise.all(
            admitted.map(({entry}) =>
                this.trustCache.invalidateAccessControl(entry.shellyID)
            )
        );
        for (const {entry, record} of admitted) {
            await this.fireApproveSideEffects(
                entry.shellyID,
                record,
                beforeApprove
            );
        }
        if (failed.length > 0) await this.restoreClaimedEntries(failed);
        this.debouncedNotifyWaitingRoom();
        return {success, error, records};
    }

    private async restoreClaimedEntries(
        entries: WaitingEntry[]
    ): Promise<void> {
        await Promise.all(
            entries.map(async (entry) => {
                try {
                    await restoreClaimedPending(entry);
                } catch (err) {
                    this.logger.warn(
                        'Failed to restore claimed entry %s',
                        entry.shellyID,
                        {err}
                    );
                }
            })
        );
    }

    // Claims live entries so the denied row keeps the status snapshot; no row is an error
    private async denyByExternalIdsImpl(input: DenyImplInput) {
        const {organizationId, externalIds, username, kind} = input;
        const success: string[] = [];
        const error: string[] = [];
        const deniedIds: number[] = [];

        if (externalIds.length === 0) return {success, error, deniedIds};

        // A null org would let the DENIED flip hit another org's row by global external_id; refuse
        if (!organizationId) {
            this.logger.error(
                'denyByExternalIdsImpl called without an organization for %d device(s) — refusing unscoped %s',
                externalIds.length,
                kind
            );
            for (const id of externalIds) error.push(id);
            return {success, error, deniedIds};
        }

        const claims = await this.claimPendingEntries(
            organizationId,
            externalIds
        );
        const admissions = externalIds.map((shellyID) => {
            const entry = claims.get(shellyID);
            return {
                externalId: shellyID,
                jdoc: entry ? {shellyID, status: entry.jdoc} : null
            };
        });

        // Scope to the caller's org; fn_admit_batch flips own-or-unowned rows only
        const admittedByExtId = await this.runAdmissionBatch(
            admissions,
            ACCESS_CONTROL.DENIED,
            kind,
            organizationId
        );
        if (!admittedByExtId) {
            await this.restoreClaimedEntries([...claims.values()]);
            for (const id of externalIds) error.push(id);
            return {success, error, deniedIds};
        }

        const counter =
            kind === 'quarantine'
                ? 'waiting_room_quarantined'
                : 'waiting_room_denied';

        const failed: WaitingEntry[] = [];
        for (const shellyID of externalIds) {
            const record = admittedByExtId.get(shellyID);
            if (!record) {
                const claimed = claims.get(shellyID);
                if (claimed) failed.push(claimed);
                error.push(shellyID);
                continue;
            }
            this.recorder.incrementCounter(counter);
            this.logAudit((audit) => audit.logDeviceDelete(shellyID, username));
            success.push(shellyID);
            deniedIds.push(record.id);
            await this.trustCache.invalidateAccessControl(shellyID);
            this.fireDenySideEffects(shellyID, kind);
        }
        if (failed.length > 0) await this.restoreClaimedEntries(failed);
        return {success, error, deniedIds};
    }

    // DB already DENIED. Hook errors logged, never propagated.
    private fireDenySideEffects(
        shellyID: string,
        kind: 'deny' | 'quarantine'
    ): void {
        try {
            const device = this.pendingDevices.take(shellyID);
            if (device) {
                this.reconnectLimiter.clear(shellyID);
                if (kind === 'quarantine') device.onQuarantine();
                else device.onDeny();
            }
            // A deny with no pending device means the close hooks never ran.
            this.logger.info(
                'deny side effects for %s: pending device present=%s',
                shellyID,
                device !== undefined
            );
            connectionDevices.deleteDevice(shellyID);
        } catch (err) {
            this.logger.warn(
                'Post-%s side effects failed for %s (DB already DENIED)',
                kind,
                shellyID,
                {err}
            );
        }
    }

    // Waiting Room orgs of pending sockets held here; null for a socket filed under none
    pendingDeviceOrganizations(): Set<string | null> {
        const organizations = new Set<string | null>();
        for (const entry of this.pendingDevices.values()) {
            organizations.add(entry.organizationId);
        }
        return organizations;
    }

    // True when this process holds the device's socket, live or still pending.
    holdsDeviceSocket(shellyID: string): boolean {
        return (
            connectionDevices.getDevice(shellyID) !== undefined ||
            this.pendingDevices.has(shellyID)
        );
    }

    // The row's access decides if a socket stays; a deny closes it, a peer never quarantines
    enforceStoredAccess(shellyID: string, access: number | undefined): void {
        if (access === this.waitingRoomStore.ACCESS_CONTROL.ALLOWED) return;
        if (!this.holdsDeviceSocket(shellyID)) return;
        if (access === this.waitingRoomStore.ACCESS_CONTROL.DENIED) {
            this.fireDenySideEffects(shellyID, 'deny');
            return;
        }
        if (connectionDevices.getDevice(shellyID)) {
            connectionDevices.deleteDevice(shellyID);
        }
    }

    // A peer changed access and only its signal is heard here, so the current row decides
    private async enforcePeerAccessChange(shellyID: string): Promise<void> {
        if (!this.holdsDeviceSocket(shellyID)) return;
        const row = await this.waitingRoomStore.accessControl(shellyID);
        this.enforceStoredAccess(shellyID, row?.control_access);
    }

    // Destructive: persists DENIED, rewrites device WS config and reboots; needs factory reset
    async quarantineDevicesByExternalIds(
        externalIds: string[],
        username?: string,
        organizationId?: string
    ) {
        const result = await this.denyByExternalIdsImpl({
            organizationId,
            externalIds,
            username,
            kind: 'quarantine'
        });
        if (organizationId) {
            await this.dropStoreEntries(organizationId, result.success);
        }
        this.debouncedNotifyWaitingRoom();
        return result;
    }

    // Authenticated reject; persists DENIED so the device stops auto-queueing.
    async denyDevicesByExternalIds(
        externalIds: string[],
        username?: string,
        organizationId?: string
    ) {
        const result = await this.denyByExternalIdsImpl({
            organizationId,
            externalIds,
            username,
            kind: 'deny'
        });
        if (organizationId) {
            await this.applyRejectCooldown(organizationId, result.success);
            await this.dropStoreEntries(organizationId, result.success);
        }
        this.debouncedNotifyWaitingRoom();
        return result;
    }

    // A polite reject keeps the device connecting; suppress re-queue churn briefly
    private async applyRejectCooldown(
        organizationId: string,
        shellyIDs: string[]
    ): Promise<void> {
        for (const shellyID of shellyIDs) {
            try {
                await WaitingRoom.onOperatorAndLegacyOrg(
                    organizationId,
                    shellyID,
                    markRejected
                );
            } catch (err) {
                this.logger.warn('Reject cooldown failed for %s', shellyID, {
                    err
                });
            }
        }
    }

    // Safety net for a transient claim failure: clears any leftover entry the claim missed
    private async dropStoreEntries(
        organizationId: string,
        shellyIDs: string[]
    ): Promise<void> {
        for (const shellyID of shellyIDs) {
            try {
                await WaitingRoom.onOperatorAndLegacyOrg(
                    organizationId,
                    shellyID,
                    dropPending
                );
            } catch (err) {
                this.logger.warn('Store cleanup failed for %s', shellyID, {
                    err
                });
            }
        }
    }

    async denyDevice(id: number, username?: string) {
        await this.waitingRoomStore.denyAccessControl(id);
        const taken = await this.takeDecidedDevice(id);
        if (!taken) return false;
        const {externalId, device} = taken;
        if (device) {
            this.reconnectLimiter.clear(externalId);
            device.onDeny();
            this.recorder.incrementCounter(CONN_METRIC.waitingRoomDenied);
        }
        // The row is denied whether or not a live device was pending, so audit can't depend on one
        this.logAudit((audit) => audit.logDeviceDelete(externalId, username));
        connectionDevices.deleteDevice(externalId);
        this.debouncedNotifyWaitingRoom();
        return !!device;
    }

    async getDenied(organizationId: string) {
        const response =
            await this.waitingRoomStore.getDeniedDevices(organizationId);
        const devices: Record<
            string,
            ReturnType<typeof sanitizePendingPayload> & {shellyID: string}
        > = {};
        for (const dev of response) {
            // external_id is the device identity; dev.id is an internal serial.
            const payload = Object.assign(sanitizePendingPayload(dev.jdoc), {
                shellyID: dev.external_id
            });
            payload.status = withResolvedDeviceModel(
                dev.external_id,
                payload.status
            ) as typeof payload.status;
            devices[dev.external_id] = payload;
        }
        return devices;
    }

    stop() {
        if (this.wrNotifyTimer) {
            clearTimeout(this.wrNotifyTimer);
            this.wrNotifyTimer = null;
        }
        this.pendingDevices.stop();
        this.reconnectLimiter.clearAll();
    }

    // Makes a second call a no-op; the token guard covers stale-after-install only
    private static makeSingleUseRestore(revert: () => void): RestoreSeam {
        let consumed = false;
        return () => {
            if (consumed) return;
            consumed = true;
            revert();
        };
    }

    // Claim entries filed under their recorded default org
    private static async claimLegacyDefaultOrg(
        operatorOrganizationId: string,
        shellyID: string
    ): Promise<WaitingEntry | null> {
        const defaultOrg = gatelessDeviceOrg();
        if (!defaultOrg || operatorOwnsGatelessOrg(operatorOrganizationId)) {
            return null;
        }
        // Per-ID fallback; scanning the whole room is O(devices^2), so peek the HASH field
        const pending = await getPending(defaultOrg, shellyID);
        if (pending?.authMethod !== 'none') return null;
        const claimed = await claimPending(defaultOrg, shellyID);
        if (!claimed) return null;
        // A reconnect can replace the entry between peek and claim; never take a token-owned one
        if (claimed.authMethod !== 'none') {
            await restoreClaimedPending(claimed);
            return null;
        }
        return claimed;
    }

    // Pending devices sit under the operator org and, if unidentified, the default org
    private static async onOperatorAndLegacyOrg(
        organizationId: string,
        shellyID: string,
        apply: (org: string, shellyID: string) => Promise<unknown>
    ): Promise<void> {
        await apply(organizationId, shellyID);
        const defaultOrg = gatelessDeviceOrg();
        if (defaultOrg && !operatorOwnsGatelessOrg(organizationId)) {
            await apply(defaultOrg, shellyID);
        }
    }
}
