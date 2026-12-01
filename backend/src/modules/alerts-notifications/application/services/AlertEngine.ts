// AlertEngine — rule eval + instance upsert + inbox/delivery fan-out + WS emit.
// Rule cache is per-org, invalidated by Rule mutation events.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config';
import * as PostgresProvider from '../../../../platform/database/PostgresProvider';
import {
    runAsBackgroundDbWork,
    runAsDbWorkload
} from '../../../../platform/database/services/databaseDbWorkPriority.service';
import {
    type PostgresTxContext,
    withPostgresTransaction
} from '../../../../platform/database/services/databasePostgresTxEntry.service';
import * as Observability from '../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {
    type OrgSignal,
    onAnyOrg
} from '../../../../platform/redis/services/redisOrgSignals.service';
import {internalCaller} from '../../../../platform/rpc/callerFactory';
import {describeError} from '../../../../platform/rpc/utils/errorDescription';
import {BoundedMap} from '../../../../platform/shared/services/boundedMap';
import {fireAndForget} from '../../../../platform/shared/services/fireAndForget';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {logTenantEvent} from '../../../../platform/shared/services/logging/tenantLogEvent';
import {runInTenantScope} from '../../../../platform/shared/services/logScope';
import {runBoundedParallel} from '../../../../platform/shared/services/runBoundedParallel';
import {SingleFlight} from '../../../../platform/shared/services/singleFlight';
import {withTimeout} from '../../../../platform/shared/services/withTimeout';
import {
    ALERT_RULE_KIND_DESCRIPTOR_BY_KEY,
    type AlertRuleKind,
    type AlertSeverity,
    publicAlertRuleKind,
    type ScopeSelector,
    storedAlertRuleKind
} from '../../../../types/api/alert';
import {DevicesEventsFacade} from '../../../devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '../../../devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '../../../devices/public/facade/devices.registry.facade';
import {DevicesShellyEventsFacade} from '../../../devices/public/facade/devices.shellyEvents.facade';
import {identityAccess} from '../../../identity-access/public/facade/identityAccess.facade';
import {organization} from '../../../organization/public/facade/organization.facade';
import {VirtualDevicesFacade} from '../../../virtual-devices/public/facade/virtualDevices.facade';
import {VirtualDevicesReadsFacade} from '../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {buildDeviceOfflineMatch} from '../utils/alert/evaluators/deviceOffline';
import {fieldFingerprintV2} from '../utils/alert/fingerprint';
import {matchesScope} from '../utils/alert/scope';
import {alertAlreadyFiring} from '../utils/alert/states';
import {
    BLUETOOTH_KIND,
    type ClearedReading,
    type ClearMatch,
    type Evaluator,
    type LoadedAlertRule,
    type MatchResult,
    type NormalizedEvent
} from '../utils/alert/types';
import {offlineFireJobKey} from '../utils/delivery/alertsNotificationsOutboxJobKeys.util';
import {OutboxWorker} from '../workers/delivery/OutboxWorker';
import * as AlertEvents from './AlertEvents';
import {ruleIsActiveAt} from './alert/activeWindow';
import {AlertFireMetrics, alertFireMetrics} from './alert/alertFireMetrics';
import {
    type FixtureCandidate,
    resolveLeakAttribution,
    withLeakAttribution
} from './alert/coldChainAttribution';
import {
    bluetoothAlertDevice,
    deviceSnapshotFromStoredRow,
    promotedComponentsByGateway,
    type StoredDeviceSnapshotRow,
    storedDeviceSnapshots
} from './alert/deviceSnapshots';
import {
    AlertEvaluationPort,
    type OrganizationRuleEvaluationRequest
} from './alert/evaluationPort';
import {Evaluators} from './alert/evaluators';
import {
    collectLeafRuleIds,
    evaluateComposite,
    hydrateTree,
    type LeafState,
    readCompositeTree,
    synthesizeCompositeHit
} from './alert/evaluators/composite';
import {motionClearTimeoutSec} from './alert/evaluators/motionDetected';
import {FireBatchWriter} from './alert/fireBatchWriter';
import {
    canonicalAlertFingerprint,
    canonicalizeAlertMatch,
    findCurrentDeviceExternalId,
    type LogicalDeviceHint,
    resolveLogicalDeviceId
} from './alert/logicalDeviceFingerprint';
import {type AlertIdentity, NotifiedFallback} from './alert/notifiedFallback';
import {
    alertStateKey,
    alertStateRecheckDelayMs,
    OpenAlertSet
} from './alert/openAlertSet';
import {
    AlertReadAbortedError,
    type OpenInstanceReadBatch,
    OpenInstanceReadBatchService,
    type OpenInstanceRow
} from './alert/openInstanceReadBatch';
import {
    bluetoothDevicesForPresence,
    deviceReachability
} from './alert/reachability';
import {type RuleRowShape, rowToLoadedRule} from './alert/ruleRow';
import {hydratePublicRuleScopes} from './alert/ruleScopePersistence';
import {storedDevicePresence} from './alert/storedPresence';
import {SubjectMembershipResolver} from './alert/subjectForEvent';
import {
    claimSystemHealthPublication,
    type SystemHealthPublicationFence,
    SystemHealthPublicationFenceScope
} from './alert/systemHealthPublicationFence';
import {renderTemplate} from './alert/templateRenderer';
import {
    attachVirtualRoleContext,
    enrichVirtualAlertMatch
} from './alert/virtualDeviceAlerts';
import {buildAlertPayload} from './notification/AlertPayloadBuilder';
import {MessageTemplateResolver} from './notification/messageTemplateResolver';
import {
    type DeliveryJobReference,
    NotificationRouter
} from './notification/NotificationRouter';
import {RecipientResolver} from './notification/RecipientResolver';

import type {LiveDevice} from '../../../devices/public/types/devices.device.types';
import type {event_data_t} from '../../../devices/public/types/devices.eventData.types';
import type {VirtualEntityResolution} from '../../../virtual-devices/public/types/virtualDevices.projection.types';
import type {SourceSnapshot} from '../../../virtual-devices/public/types/virtualDevices.readModel.types';
import type {
    DeliveryEscalationStagePayload,
    OfflineFirePayload,
    OfflineFireTaskPayload,
    StateHoldPayload,
    StateHoldTaskPayload
} from '../types/delivery/alertsNotificationsOutbox.types';
import type {
    DeliveryPayload,
    ResolvedMessageTemplate
} from '../types/delivery/types';

// One entry per (tenant, rule, fingerprint); a missing entry means unknown.
// `request` is the last upsert request that left the alert open: the same
// request again cannot change the row, so it needs no database call.
interface AlertInstanceTransitionState {
    organizationId: string;
    open: boolean;
    request?: string;
    latched?: boolean;
    recheckAtMs: number;
}

export {alertStateRecheckDelayMs};

type DeviceEventEnvelope = Parameters<
    Parameters<DevicesShellyEventsFacade['onDeviceEvent']>[0]
>[0];

/** The row an operator action (ack, resolve, silence) returned. */
export interface OperatorChangedAlert {
    id: number;
    organization_id: string;
    rule_id: number;
    fingerprint: string;
    state: string;
    resolved_at: Date | string | null;
}

// --- Upsert + inbox + WS -------------------------------------------------

interface UpsertedInstance {
    id: number;
    organization_id: string;
    rule_id: number;
    rule_kind: AlertRuleKind;
    state: string;
    severity: AlertSeverity;
    source_subject_type: string;
    source_subject_id: string;
    title: string;
    message: string;
    fingerprint: string;
    context: Record<string, unknown> | null;
    active_since: string;
    last_triggered_at: string;
    last_notified_at?: string | null;
    resolved_at?: string | null;
    silenced_until?: string | null;
    was_created: boolean;
    changed: boolean;
}

// Only an explicit changed=false suppresses — absent (pre-6936 row shape)
// fails open to the emit.
function rowChanged(instance: UpsertedInstance): boolean {
    return instance.changed !== false;
}

type EvaluationInstanceState =
    | 'pending'
    | 'recovering'
    | 'no_data'
    | 'evaluation_error';

interface InsertedInboxItem {
    id: number;
    organization_id: string;
    user_id: string;
    kind: 'alert_created' | 'alert_updated' | 'alert_resolved' | 'alert_digest';
    state: 'unread' | 'read';
    alert_id: number | null;
}

interface InboxRecipients {
    /** The rule's users, read before any transaction opens. */
    readonly userIds: readonly string[];
    readonly txId?: number;
}

interface EventEvaluationContext {
    readonly event: NormalizedEvent;
    readonly resolveDevice: () => Promise<LogicalDeviceHint | undefined>;
}

interface RuleEvaluation {
    rule: LoadedAlertRule;
    evaluator: Evaluator;
}

// One org run at a time. A request landing while a run is queued merges into
// it; one landing mid-run merges into ONE trailing rerun, so post-run state is
// never stale. A run carries the union of the changed devices; any request
// without ids widens it to the whole org. SingleFlight tracks the running one.
interface OrgEvaluationRequest {
    reason: 'scope_changed' | 'startup';
    /** null re-checks the whole org. */
    externalIds: Set<string> | null;
}

/** The devices one initial-evaluation run judges, read once for all rules. */
interface StatusSubjects {
    live: LiveDevice[];
    stored: StoredDeviceSnapshotRow[];
    promoted: ReadonlyMap<string, ReadonlySet<string>>;
}

interface InitialEvaluationRun {
    subjects: () => Promise<StatusSubjects>;
    /** Only named devices changed; the sweep already re-judges every subject. */
    scoped: boolean;
}

// Window and absence rules are judged by the sweep. The sweep connects itself
// when it loads, so the engine never imports the module that imports it.
type SweepRunner = (
    organizationId: string,
    nowMs: number,
    ruleIds: number[]
) => Promise<unknown>;

interface FireProgress {
    stage: 'prepare' | 'write' | 'route' | 'record' | 'committed';
}

// --- Fire writer ---------------------------------------------------------

// A fire after prepare: everything its transaction needs, read beforehand.
interface QueuedFire {
    readonly publicationFence?: SystemHealthPublicationFence;
    readonly rule: LoadedAlertRule;
    readonly match: MatchResult;
    readonly device: LogicalDeviceHint | undefined;
    readonly recipientUserIds: readonly string[];
    readonly progress: FireProgress;
}

interface WrittenFire {
    instance: UpsertedInstance;
    changed: boolean;
    deliver: boolean;
}

// Fires handed over together share the writer's next batch; awaiting each in
// turn would cost a tick per fire. The first failure is rethrown at the end.
class PendingFires {
    readonly #outcomes: Array<Promise<{error: unknown} | undefined>> = [];

    add(fire: Promise<void>): void {
        this.#outcomes.push(
            fire.then(
                () => undefined,
                (error: unknown) => ({error})
            )
        );
    }

    async settled(): Promise<void> {
        for (const outcome of await Promise.all(this.#outcomes)) {
            if (outcome) throw outcome.error;
        }
    }
}

// rule.summaryTemplate / messageTemplate, when present, drive the
// STORED alert title/message via the upsert. The same context is reused
// downstream by the delivery renderer so the inbox shows the same text
// every channel does.
export function applyRuleTemplates(
    rule: LoadedAlertRule,
    match: MatchResult
): MatchResult {
    if (!rule.summaryTemplate && !rule.messageTemplate) return match;
    const ctx = {
        alert: {
            id: 0,
            title: match.title,
            message: match.message,
            severity: match.severity ?? rule.severity,
            state: 'active',
            source: {
                type: match.subject.type,
                id: match.subject.id
            },
            firedAt: '',
            activeSince: ''
        },
        rule: {
            id: rule.id,
            name: rule.name,
            kind: rule.kind,
            runbookUrl: rule.runbookUrl
        },
        context: match.context ?? {},
        labels: {}
    };
    const title = rule.summaryTemplate
        ? renderTemplate(rule.summaryTemplate, ctx).rendered || match.title
        : match.title;
    const message = rule.messageTemplate
        ? renderTemplate(rule.messageTemplate, ctx).rendered || match.message
        : match.message;
    return {...match, title, message};
}

// A first-ever fire notifies; a re-fire waits out cooldownSec.
//
// "Never notified before" is the test, not "this row is new". A new row is not
// a new alert: at the default dedupeWindowSec of 0 every resolve-then-refire
// inserts one, and short-circuiting on was_created meant cooldown was dead
// unless the operator had also set a dedupe window — one control silently
// switching another on. lastNotifiedMs carries the memory across those rows.
// Cooldown 0 notifies on change only: a new alert, a reopen, a severity or
// title change. Above 0, an unchanged alert repeats after the cooldown.
export function shouldDeliverAfterCooldown(
    rule: LoadedAlertRule,
    instance: UpsertedInstance,
    lastNotifiedMs?: number
): boolean {
    if (rule.cooldownSec <= 0) return rowChanged(instance);
    const dbLast = instance.last_notified_at
        ? new Date(instance.last_notified_at).getTime()
        : 0;
    const last = Math.max(
        Number.isFinite(dbLast) ? dbLast : 0,
        lastNotifiedMs ?? 0
    );
    if (last === 0) return true;
    return Date.now() - last >= rule.cooldownSec * 1000;
}

/** Read offlineForSec from device_offline config; null when unconfigured. */
export function offlineForSecOf(rule: LoadedAlertRule): number | null {
    const v = rule.config.offlineForSec;
    return typeof v === 'number' && v > 0 ? v : null;
}

interface OpenInstanceScope {
    organizationId: string;
    ruleId: number;
}

export function stateHoldDeviceRetry(
    attempt: number | undefined,
    maxRetries: number
): {retry: boolean; nextAttempt: number} {
    const nextAttempt = (attempt ?? 0) + 1;
    return {retry: nextAttempt <= maxRetries, nextAttempt};
}

interface AlertResolutionRequest {
    rule: LoadedAlertRule;
    fingerprintV2: string;
    device?: LogicalDeviceHint;
    reads?: OpenInstanceReadBatch;
    cleared?: ClearedReading;
}

export interface PreparedAlertResolution {
    publicationFence?: SystemHealthPublicationFence;
    rule: LoadedAlertRule;
    persistedFingerprint: string;
    open: Promise<boolean>;
    cleared?: ClearedReading;
}

// --- Group flush --------------------------------------------------------

// Called by OutboxWorker when a delivery_group_flush task fires. Loads
// members, builds one multi-alert payload per endpoint, enqueues one
// delivery_send, then records the notification and reschedules if the
// group is still active.
interface GroupFlushRow {
    endpoint_id: number;
    alert_ids: number[];
    organization_id: string;
}

interface GroupAlertRow {
    id: number;
    organization_id: string;
    rule_id: number;
    rule_kind: string;
    state: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
    source_subject_type: string;
    source_subject_id: string;
    context: Record<string, unknown> | null;
    last_triggered_at: string;
    active_since: string;
}

function buildAggregate(payloads: DeliveryPayload[]) {
    let critical = 0;
    let warning = 0;
    let info = 0;
    for (const p of payloads) {
        if (p.severity === 'critical') critical++;
        else if (p.severity === 'warning') warning++;
        else info++;
    }
    const firedAts = payloads.map((p) => p.firedAt).sort();
    return {
        total: payloads.length,
        critical,
        warning,
        info,
        firstAt: firedAts[0] ?? '',
        lastAt: firedAts[firedAts.length - 1] ?? ''
    };
}

interface FlushBatch {
    rows: GroupFlushRow[];
    payloadFor: (alertId: number) => DeliveryPayload | null;
}

// A group belongs to one organization; an alert of another one is not sent.
export function keepGroupOrgAlerts<T extends {organization_id: string}>(
    alerts: readonly T[],
    organizationId: string
): T[] {
    const kept = alerts.filter((a) => a.organization_id === organizationId);
    if (kept.length < alerts.length) {
        Observability.incrementCounter(
            'alert_flush_cross_org_skipped',
            alerts.length - kept.length
        );
    }
    return kept;
}

function firedAtMs(payload: DeliveryPayload): number {
    const ms = Date.parse(payload.firedAt);
    return Number.isNaN(ms) ? 0 : ms;
}

// Newest fire first; ties break on the newer id so two renders never disagree.
function byFiredAtDescending(a: DeliveryPayload, b: DeliveryPayload): number {
    const byTime = firedAtMs(b) - firedAtMs(a);
    return byTime !== 0 ? byTime : (b.alertId ?? 0) - (a.alertId ?? 0);
}

// Every channel renders the leader first, so the batch is ordered once here: newest leads.
export function buildEnvelope(payloads: DeliveryPayload[]): DeliveryPayload {
    const ordered = [...payloads].sort(byFiredAtDescending);
    const [leader, ...siblings] = ordered;
    return {
        ...leader,
        siblings: siblings.length > 0 ? siblings : undefined,
        aggregate: siblings.length > 0 ? buildAggregate(ordered) : undefined
    };
}

type RoutableEscalationAlert = {
    id: number;
    organization_id: string;
    rule_id: number;
    rule_kind: string;
    state: string;
    severity: 'info' | 'warning' | 'critical';
    source_subject_type: string;
    source_subject_id: string;
    title: string;
    message: string;
    active_since: string;
    last_triggered_at: string;
    silenced_until?: string | null;
};

function projectedVirtualStatusEvent(
    organizationId: string,
    externalId: string,
    entities: readonly VirtualEntityResolution[],
    componentIds: ReadonlyMap<string, number>
): NormalizedEvent {
    const status: Record<string, unknown> = {};
    const roles: Record<string, unknown> = {};
    for (const entity of entities) {
        const componentId =
            componentIds.get(entity.roleKey) ?? entity.entity.properties.id;
        status[`${entity.entity.type}:${componentId}`] = entity.status;
        status[entity.entity.id] = entity.status;
        roles[entity.roleKey] = {
            available: entity.online,
            value: entity.status,
            source: {
                deviceExternalId: entity.sourceDeviceExternalId,
                componentKey: entity.sourceComponentKey
            }
        };
    }
    status.virtualdevice = {roles};
    const device = virtualAlertDeviceSnapshot(externalId, entities, status);
    return {
        kind: 'device_status_changed',
        organizationId,
        shellyID: externalId,
        status,
        device
    };
}

export function virtualAlertDeviceSnapshot(
    externalId: string,
    entities: readonly VirtualEntityResolution[],
    status: Record<string, unknown>
): LiveDevice {
    const online = entities.some((entity) => entity.online);
    return {
        id: entities[0]?.deviceListId ?? 0,
        shellyID: externalId,
        status,
        info: {name: externalId},
        entities: entities.map((entity) => entity.entity),
        profile: {flags: {isBattery: false}},
        presence: online ? 'online' : 'offline',
        online
    } as unknown as LiveDevice;
}

export interface SystemHealthEvent {
    publicationSequence?: number;
    status: 'firing' | 'resolved';
    check: string;
    title: string;
    message: string;
    metric: string;
    value: number;
    action: string;
}

export interface GrafanaAlertEvent {
    status: 'firing' | 'resolved';
    fingerprint: string;
    alertName: string;
    summary: string;
    labels: Record<string, string>;
    annotations: Record<string, string>;
}

/** What the alert engine offers its takers: lifecycle, event intake, the sweep fire path and the rule caches. */
export interface AlertEngineContract {
    start(): void;
    stop(): void;
    drainAlertFires(): Promise<void>;
    ingestEvent(event: NormalizedEvent): Promise<void>;
    reportAutomationRunFailed(
        organizationId: string,
        automationId: number,
        automationName: string,
        errorMessage: string
    ): Promise<void>;
    reportSystemHealth(
        organizationId: string,
        event: SystemHealthEvent
    ): Promise<void>;
    reportGrafanaAlert(
        organizationId: string,
        alert: GrafanaAlertEvent
    ): Promise<void>;
    connectRuleSweep(runner: SweepRunner | undefined): void;
    sweepRulesFor(organizationId: string): Promise<LoadedAlertRule[]>;
    ingestSweepMatch(rule: LoadedAlertRule, match: MatchResult): Promise<void>;
    markEvaluationState(
        rule: LoadedAlertRule,
        match: MatchResult,
        state: EvaluationInstanceState,
        isCanonical?: boolean,
        device?: LogicalDeviceHint
    ): Promise<UpsertedInstance | undefined>;
    resolveFingerprint(
        rule: LoadedAlertRule,
        fingerprintV2: string,
        device?: LogicalDeviceHint
    ): Promise<void>;
    invalidateRuleCache(organizationId: string): void;
    invalidateRecipientsCache(organizationId: string, ruleId?: number): void;
    noteOperatorAlertChange(row: OperatorChangedAlert): void;
    scheduleInitialRuleEvaluation(input: {
        organizationId: string;
        ruleId: number;
        reason: 'create' | 'enable' | 'update';
    }): void;
}

@Injectable()
export class AlertEngine implements AlertEngineContract {
    private readonly logger = getLogger('AlertEngine');

    // Fired without await — log, don't let it escape.
    private readonly logIngestError = (err: unknown): void =>
        this.logger.error('alert ingest failed', {err});

    // --- Rule cache ----------------------------------------------------------

    // FM_ALERT_RULES_CACHE_MAX / FM_ALERT_RULES_CACHE_TTL_MS.
    private readonly rulesByOrg = new BoundedMap<string, LoadedAlertRule[]>({
        maxSize: tuning.alert.rulesCacheMax,
        ttlMs: tuning.alert.rulesCacheTtlMs
    });

    private readonly rulesInflight = new SingleFlight<
        string,
        LoadedAlertRule[]
    >('alert_rules');

    // Sized for every rule and subject of a large fleet (about 150 bytes each);
    // the re-check bounds a transition missed from another process.
    private readonly ALERT_STATE_MAX = 200_000;

    private alertStateSignalsSubscribed = false;

    // The longest re-check delay; readAlertState drops an entry earlier.
    private readonly alertInstanceTransitionState = new BoundedMap<
        string,
        AlertInstanceTransitionState
    >({
        maxSize: this.ALERT_STATE_MAX,
        ttlMs: alertStateRecheckDelayMs(1)
    });

    private readonly alertTransitionLoads = new SingleFlight<string, boolean>(
        'alert_transition_state'
    );

    private readonly alertResolutionFlights = new SingleFlight<string, void>(
        'alert_resolution'
    );

    private readonly alertTransitionKey = alertStateKey;

    private readonly orgEvalInflight = new SingleFlight<string, void>(
        'alert_org_eval'
    );

    private readonly orgEvalQueued = new Map<string, OrgEvaluationRequest>();

    private readonly orgEvalRerunPending = new Map<
        string,
        OrgEvaluationRequest
    >();

    private sweepRunner: SweepRunner | undefined;

    // The default alert connection ceiling; the second only for an overdue batch.
    private readonly ALERT_FIRE_MAX_FLUSHES = 2;

    private readonly fireWriter = new FireBatchWriter<
        QueuedFire,
        WrittenFire | undefined
    >({
        maxRows: tuning.alert.fireBatchMaxRows,
        tickMs: tuning.alert.fireBatchTickMs,
        maxFlushes: this.ALERT_FIRE_MAX_FLUSHES,
        observer: alertFireMetrics,
        // Background alert work whichever caller's timer started the flush.
        commit: (fires) =>
            runAsBackgroundDbWork(() =>
                runAsDbWorkload('alert', () => this.writeFireBatch(fires))
            )
    });

    // --- component_state / component_threshold sustained condition (forSec) --

    // fingerprint -> the hold we enqueued, so a clear can cancel by key without
    // parsing the fingerprint, and a transition is distinguished from a stay.
    private readonly stateHoldPending = new BoundedMap<
        string,
        StateHoldPayload
    >({
        maxSize: 100_000,
        ttlMs: 25 * 60 * 60 * 1000
    });

    // If the device isn't back when the hold fires (e.g. right after a restart),
    // reschedule a bounded number of times so the held alert isn't silently lost.
    private readonly STATE_HOLD_DEVICE_RETRY_MS = 30_000;

    private readonly STATE_HOLD_MAX_DEVICE_RETRIES = 5;

    private readonly ruleInputTypes = new WeakMap<
        LoadedAlertRule,
        ReadonlySet<string> | null
    >();

    // --- Bus subscriptions + lifecycle --------------------------------------

    private started = false;

    private readonly listenerIds: number[] = [];

    private deviceEventUnsubscribe: (() => void) | undefined;

    private readonly promotedKeysByRoutes = new WeakMap<
        ReadonlyMap<string, unknown>,
        ReadonlySet<string>
    >();

    constructor(
        private readonly recipientResolver: RecipientResolver,
        private readonly notifiedFallback: NotifiedFallback,
        private readonly fenceScope: SystemHealthPublicationFenceScope,
        private readonly router: NotificationRouter,
        private readonly subjects: SubjectMembershipResolver,
        private readonly evaluationPort: AlertEvaluationPort,
        private readonly outbox: OutboxWorker,
        private readonly openAlertSet: OpenAlertSet,
        private readonly messageTemplateResolver: MessageTemplateResolver,
        private readonly fireMetrics: AlertFireMetrics,
        private readonly virtualDevices: VirtualDevicesFacade,
        private readonly evaluators: Evaluators,
        private readonly readBatches: OpenInstanceReadBatchService,
        private readonly shellyEvents: DevicesShellyEventsFacade,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade,
        private readonly devicesReads: DevicesReadsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.evaluationPort.registerOrganizationRuleEvaluator(
            this.scheduleOrganizationRuleEvaluation.bind(this)
        );
        this.fireMetrics.watchAlertFireQueue(this.fireWriter);
    }

    private async loadRulesForOrg(
        organizationId: string
    ): Promise<LoadedAlertRule[]> {
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_rule_list_enabled',
            {p_organization_id: organizationId}
        );
        const rows = (result?.rows ?? []) as RuleRowShape[];
        await hydratePublicRuleScopes(organizationId, rows);
        return rows.map(rowToLoadedRule);
    }

    private async rulesFor(organizationId: string): Promise<LoadedAlertRule[]> {
        const cached = this.rulesByOrg.get(organizationId);
        if (cached) return cached;
        return this.rulesInflight.run(organizationId, async () => {
            const loaded = await this.loadRulesForOrg(organizationId);
            this.rulesByOrg.set(organizationId, loaded);
            return loaded;
        });
    }

    private readAlertState(
        key: string
    ): AlertInstanceTransitionState | undefined {
        const entry = this.alertInstanceTransitionState.get(key);
        if (entry && entry.recheckAtMs <= Date.now()) {
            this.alertInstanceTransitionState.delete(key);
            return undefined;
        }
        return entry;
    }

    private rememberOpenAlertInstance(
        organizationId: string,
        ruleId: number,
        fingerprint: string,
        known: {request?: string; latched?: boolean} = {}
    ): void {
        this.alertInstanceTransitionState.set(
            this.alertTransitionKey(organizationId, ruleId, fingerprint),
            {
                organizationId,
                open: true,
                ...known,
                recheckAtMs: Date.now() + alertStateRecheckDelayMs()
            }
        );
    }

    private rememberClosedAlertInstance(
        organizationId: string,
        ruleId: number,
        fingerprint: string
    ): void {
        this.alertInstanceTransitionState.set(
            this.alertTransitionKey(organizationId, ruleId, fingerprint),
            {
                organizationId,
                open: false,
                recheckAtMs: Date.now() + alertStateRecheckDelayMs()
            }
        );
    }

    private knownOpen(key: string): boolean {
        return this.readAlertState(key)?.open === true;
    }

    private invalidateAlertTransitionState(organizationId: string): void {
        for (const [key, state] of this.alertInstanceTransitionState) {
            if (state.organizationId === organizationId) {
                this.alertInstanceTransitionState.delete(key);
            }
        }
    }

    // Tell other Fleet processes; each drops the same state on receipt.
    private publishAlertStateChanged(
        organizationId: string,
        alertKey?: string
    ): void {
        this.openAlertSet.publishAlertStateChange(
            organizationId,
            alertKey ? {alertKey} : {}
        );
    }

    applyAlertStateSignal(signal: OrgSignal): void {
        if (signal.kind !== 'alert-state-changed') return;
        if (this.openAlertSet.applyPeerAlertSignal(signal)) {
            this.invalidateAlertTransitionState(signal.orgId);
        } else if (typeof signal.alertKey === 'string') {
            // The key comes from a peer and the map holds every tenant's keys, so
            // drop the entry only when it is the signalling tenant's own.
            const entry = this.alertInstanceTransitionState.get(
                signal.alertKey
            );
            if (entry?.organizationId === signal.orgId) {
                this.alertInstanceTransitionState.delete(signal.alertKey);
            }
        }
    }

    /** Call after an operator changes one alert; the rest of the tenant holds. */
    noteOperatorAlertChange(row: OperatorChangedAlert): void {
        const scope = {
            organizationId: row.organization_id,
            ruleId: row.rule_id,
            fingerprint: row.fingerprint
        };
        const key = this.alertTransitionKey(
            scope.organizationId,
            scope.ruleId,
            scope.fingerprint
        );
        // The remembered request may skip a write the changed row now needs.
        this.alertInstanceTransitionState.delete(key);
        this.openAlertSet.noteAlertState(
            scope,
            row.resolved_at == null ? {id: row.id, state: row.state} : null
        );
        this.publishAlertStateChanged(scope.organizationId, key);
    }

    /** Call when a rule changes — Rule.Create / Rule.Update / Rule.Delete. */
    invalidateRuleCache(organizationId: string): void {
        this.rulesByOrg.delete(organizationId);
        this.invalidateAlertTransitionState(organizationId);
        this.openAlertSet.invalidateOpenAlertSet(organizationId);
        this.readBatches.invalidateOpenInstanceReadBatches(organizationId);
    }

    // The org open set follows the row this process just wrote.
    private noteWrittenInstance(scope: {
        organizationId: string;
        ruleId: number;
        fingerprint: string;
        instance?: UpsertedInstance;
    }): void {
        const {instance} = scope;
        this.openAlertSet.noteAlertState(
            scope,
            instance && instance.resolved_at == null
                ? {id: instance.id, state: instance.state}
                : null
        );
    }

    // Call when destination groups for a rule may have changed.
    invalidateRecipientsCache(organizationId: string, ruleId?: number): void {
        if (ruleId !== undefined) {
            this.recipientResolver.invalidateRuleRecipientUsers({
                organizationId,
                ruleId
            });
            return;
        }
        this.recipientResolver.invalidateOrganizationRecipientUsers(
            organizationId
        );
    }

    private rememberReturnedInstanceOpen(
        instance: UpsertedInstance,
        request?: string
    ): void {
        this.noteWrittenInstance({
            organizationId: instance.organization_id,
            ruleId: instance.rule_id,
            fingerprint: instance.fingerprint,
            instance
        });
        if (instance.resolved_at == null) {
            this.rememberOpenAlertInstance(
                instance.organization_id,
                instance.rule_id,
                instance.fingerprint,
                {request, latched: instance.state.startsWith('cleared')}
            );
        } else {
            this.rememberClosedAlertInstance(
                instance.organization_id,
                instance.rule_id,
                instance.fingerprint
            );
        }
        if (rowChanged(instance)) {
            this.publishAlertStateChanged(
                instance.organization_id,
                this.alertTransitionKey(
                    instance.organization_id,
                    instance.rule_id,
                    instance.fingerprint
                )
            );
        }
    }

    // Everything the upsert decides on besides the stored row (message and
    // context are stored once at open and do not count as a change).
    private upsertRequestKey(
        rule: LoadedAlertRule,
        match: MatchResult
    ): string {
        const floors = identityAccess.groupPolicy().severityFloorByType;
        return JSON.stringify([
            match.severity ?? rule.severity,
            match.title,
            match.subject.type,
            match.subject.id,
            floors.standard,
            floors.operational,
            floors.critical,
            floors.custom,
            rule.dedupeWindowSec
        ]);
    }

    private async upsertInstance(
        rule: LoadedAlertRule,
        match: MatchResult,
        isCanonical: boolean,
        device: LogicalDeviceHint | undefined,
        tx: PostgresTxContext
    ): Promise<UpsertedInstance | undefined> {
        const persistedMatch = isCanonical
            ? match
            : await canonicalizeAlertMatch(
                  rule.organizationId,
                  rule.id,
                  match,
                  device
              );
        const policy = identityAccess.groupPolicy();
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_upsert',
            {
                p_organization_id: rule.organizationId,
                p_rule_id: rule.id,
                p_rule_kind: storedAlertRuleKind(rule.kind),
                p_severity: persistedMatch.severity ?? rule.severity,
                p_subject_type: persistedMatch.subject.type,
                p_subject_id: persistedMatch.subject.id,
                p_title: persistedMatch.title,
                p_message: persistedMatch.message,
                p_fingerprint_v2: persistedMatch.fingerprintV2,
                p_context: JSON.stringify(persistedMatch.context ?? {}),
                p_default_floor_standard: policy.severityFloorByType.standard,
                p_default_floor_operational:
                    policy.severityFloorByType.operational,
                p_default_floor_critical: policy.severityFloorByType.critical,
                p_default_floor_custom: policy.severityFloorByType.custom,
                p_dedupe_window_sec: rule.dedupeWindowSec
            },
            tx.txId
        );
        const instance = result?.rows?.[0] as UpsertedInstance | undefined;
        if (instance) {
            // A rolled-back write must not be remembered: the next identical fire
            // would be skipped and the alert never stored.
            const request = this.upsertRequestKey(rule, persistedMatch);
            tx.onCommit(() =>
                this.rememberReturnedInstanceOpen(instance, request)
            );
        }
        return instance;
    }

    async markEvaluationState(
        rule: LoadedAlertRule,
        match: MatchResult,
        state: EvaluationInstanceState,
        isCanonical = false,
        device?: LogicalDeviceHint
    ): Promise<UpsertedInstance | undefined> {
        const persistedMatch = isCanonical
            ? match
            : await canonicalizeAlertMatch(
                  rule.organizationId,
                  rule.id,
                  match,
                  device
              );
        const floors = identityAccess.groupPolicy().severityFloorByType;
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_mark_evaluation_state',
            {
                p_organization_id: rule.organizationId,
                p_rule_id: rule.id,
                p_rule_kind: storedAlertRuleKind(rule.kind),
                p_state: state,
                p_severity: persistedMatch.severity ?? rule.severity,
                p_subject_type: persistedMatch.subject.type,
                p_subject_id: persistedMatch.subject.id,
                p_title: persistedMatch.title,
                p_message: persistedMatch.message,
                p_fingerprint_v2: persistedMatch.fingerprintV2,
                p_context: JSON.stringify({
                    ...(persistedMatch.context ?? {}),
                    lifecycleState: state
                }),
                p_default_floor_standard: floors.standard,
                p_default_floor_operational: floors.operational,
                p_default_floor_critical: floors.critical,
                p_default_floor_custom: floors.custom
            }
        );
        const instance = result?.rows?.[0] as UpsertedInstance | undefined;
        if (!instance) return undefined;
        this.rememberReturnedInstanceOpen(instance);
        if (rowChanged(instance)) {
            this.emitAlertWs(
                instance.was_created ? 'Alert.Created' : 'Alert.Updated',
                instance
            );
        }
        return instance;
    }

    // Users come only from destination groups; a rule without one skips the read.
    private async ruleRecipientUsers(rule: LoadedAlertRule): Promise<string[]> {
        if (rule.destinationGroupIds.length === 0) return [];
        return this.recipientResolver.resolveRuleRecipientUsers({
            organizationId: rule.organizationId,
            ruleId: rule.id
        });
    }

    // Returns the rows it inserted rather than emitting them, so a caller inside a
    // transaction can emit only after the commit.
    private async addInboxItems(
        rule: LoadedAlertRule,
        instance: UpsertedInstance,
        kind: 'alert_created' | 'alert_updated' | 'alert_resolved',
        recipients: InboxRecipients
    ): Promise<InsertedInboxItem[]> {
        const {txId} = recipients;
        const users =
            await this.recipientResolver.resolveInboxRecipientUsersByMode({
                organizationId: rule.organizationId,
                userIds: recipients.userIds,
                severity: instance.severity,
                txId
            });
        // rule.deliveryMode='digest' forces every recipient into the digest
        // queue, overriding per-user preference.
        if (rule.deliveryMode === 'digest') {
            const allUserIds = [
                ...users.immediateUserIds,
                ...users.digestUserIds
            ];
            await this.queueDigestInboxItems(
                rule,
                instance,
                kind,
                allUserIds,
                txId
            );
            return [];
        }
        const inserted = await this.addImmediateInboxItems(
            rule,
            instance,
            kind,
            users.immediateUserIds,
            txId
        );
        await this.queueDigestInboxItems(
            rule,
            instance,
            kind,
            users.digestUserIds,
            txId
        );
        return inserted;
    }

    private async addResolvedInboxItems(
        rule: LoadedAlertRule,
        instance: UpsertedInstance
    ): Promise<void> {
        const userIds = await this.ruleRecipientUsers(rule);
        this.emitInsertedInboxItems(
            await this.addInboxItems(rule, instance, 'alert_resolved', {
                userIds
            })
        );
    }

    private async addImmediateInboxItems(
        rule: LoadedAlertRule,
        instance: UpsertedInstance,
        kind: 'alert_created' | 'alert_updated' | 'alert_resolved',
        userIds: string[],
        txId?: number
    ): Promise<InsertedInboxItem[]> {
        if (userIds.length === 0) return [];
        const result = await PostgresProvider.callMethod(
            'notifications.fn_notification_inbox_add_batch',
            {
                p_organization_id: rule.organizationId,
                p_user_ids: userIds,
                p_kind: kind,
                p_alert_id: instance.id,
                p_subject_type: instance.source_subject_type,
                p_subject_id: instance.source_subject_id,
                p_title: instance.title,
                p_message: instance.message,
                p_available_actions: JSON.stringify([])
            },
            txId
        );
        return (result?.rows ?? []) as InsertedInboxItem[];
    }

    private async queueDigestInboxItems(
        rule: LoadedAlertRule,
        instance: UpsertedInstance,
        kind: 'alert_created' | 'alert_updated' | 'alert_resolved',
        userIds: string[],
        txId?: number
    ): Promise<void> {
        if (userIds.length === 0) return;
        await PostgresProvider.callMethod(
            'notifications.fn_notification_digest_queue_add_batch',
            {
                p_organization_id: rule.organizationId,
                p_user_ids: userIds,
                p_kind: kind,
                p_alert_id: instance.id,
                p_subject_type: instance.source_subject_type,
                p_subject_id: instance.source_subject_id,
                p_title: instance.title,
                p_message: instance.message,
                p_severity: instance.severity,
                p_flush_after: new Date(
                    Date.now() +
                        tuning.delivery.digestDefaultDelayMinutes * 60_000
                )
            },
            txId
        );
    }

    private emitInsertedInboxItems(inserted: InsertedInboxItem[]): void {
        for (const row of inserted) {
            AlertEvents.emitNotificationCreated({
                organizationId: row.organization_id,
                userId: row.user_id,
                notificationId: row.id,
                alertId: row.alert_id ?? undefined,
                kind: row.kind
            });
        }
    }

    private async handleDigestFlush(): Promise<void> {
        const result = await PostgresProvider.callMethod(
            'notifications.fn_notification_digest_flush_due',
            {p_limit: tuning.alert.groupMaxMembers}
        );
        this.emitInsertedInboxItems(
            (result?.rows ?? []) as InsertedInboxItem[]
        );
    }

    private emitAlertWs(
        method: 'Alert.Created' | 'Alert.Updated' | 'Alert.Resolved',
        instance: UpsertedInstance
    ): void {
        const params: AlertEvents.AlertWsParams = {
            organizationId: instance.organization_id,
            alertId: instance.id,
            ruleId: instance.rule_id,
            ruleKind: publicAlertRuleKind(instance.rule_kind),
            state: instance.state,
            severity: instance.severity
        };
        if (method === 'Alert.Created') AlertEvents.emitAlertCreated(params);
        else if (method === 'Alert.Updated')
            AlertEvents.emitAlertUpdated(params);
        else AlertEvents.emitAlertResolved(params);
    }

    // --- Event ingestion -----------------------------------------------------

    private async subjectForEvent(
        event: NormalizedEvent,
        scopes: readonly ScopeSelector[]
    ) {
        return this.subjects.resolveSubjectForEvent(
            event,
            PostgresProvider.callMethod,
            scopes
        );
    }

    private async logicalDeviceHint(input: {
        organizationId: string;
        externalId: string;
        device?: LiveDevice;
    }): Promise<LogicalDeviceHint> {
        const deviceId =
            input.device &&
            Number.isInteger(input.device.id) &&
            input.device.id > 0
                ? input.device.id
                : await resolveLogicalDeviceId(
                      input.organizationId,
                      input.externalId
                  );
        return {deviceId, externalId: input.externalId};
    }

    private eventEvaluationContext(
        event: NormalizedEvent
    ): EventEvaluationContext {
        let pending: Promise<LogicalDeviceHint> | undefined;
        return {
            event,
            resolveDevice: async () => {
                if (!('shellyID' in event)) return undefined;
                pending ??= this.logicalDeviceHint({
                    organizationId: event.organizationId,
                    externalId: event.shellyID,
                    device: 'device' in event ? event.device : undefined
                });
                return pending;
            }
        };
    }

    private async onTrigger(
        evaluation: RuleEvaluation,
        context: EventEvaluationContext
    ): Promise<void> {
        const {rule} = evaluation;
        const {event, resolveDevice} = context;
        await runInTenantScope(rule.organizationId, async () => {
            const fires = new PendingFires();
            for (const match of await this.collectMatches(
                evaluation,
                context
            )) {
                const device = await resolveDevice();
                if (
                    await this.maybeDeferOfflineFire(rule, event, match, device)
                ) {
                    continue;
                }
                if (await this.maybeScheduleStateHold(rule, match, device))
                    continue;
                fires.add(this.fireMatch(rule, match, false, device));
            }
            await fires.settled();
        });
    }

    // Composite synthesizes one match; matchAll preserves each matching subject.
    private async collectMatches(
        {rule, evaluator}: RuleEvaluation,
        context: EventEvaluationContext
    ): Promise<MatchResult[]> {
        const {event, resolveDevice} = context;
        // Failed identity must not consume a transition or train the evaluator.
        if (evaluator.stateful) await resolveDevice();
        if (rule.kind === 'composite') {
            const m = await this.evaluateCompositeRule(rule, context);
            return m ? [m] : [];
        }
        const matches = evaluator.matchAll
            ? evaluator.matchAll(event, rule)
            : [evaluator.match(event, rule)].filter(
                  (match): match is MatchResult => match !== null
              );
        const enriched = matches.map((match) =>
            attachVirtualRoleContext(match, event)
        );
        if (rule.kind !== 'flood_alarm' || enriched.length === 0)
            return enriched;
        return this.attributeFloodMatches(enriched, event);
    }

    private fixtureCandidates(): FixtureCandidate[] {
        return this.devicesRegistry.getAll().map((device) => ({
            shellyID: device.shellyID,
            name: device.info?.name as string | undefined,
            status: (device.status ?? {}) as Record<string, unknown>
        }));
    }

    // A leak sensor says "wet here"; the fixture that shed the water is a
    // different device. Degrade loudly: a failed attribution is logged and
    // counted, and the flood alert still fires unattributed — losing a critical
    // water alarm because a lookup failed would be the worse outcome.
    private async attributeFloodMatches(
        matches: readonly MatchResult[],
        event: NormalizedEvent
    ): Promise<MatchResult[]> {
        if (!('shellyID' in event)) return [...matches];
        try {
            const excursion = await resolveLeakAttribution(event.shellyID, {
                fixtureCandidates: this.fixtureCandidates,
                locationIdsOf: async (shellyID) =>
                    (
                        await this.subjects.resolveSubjectForEvent(
                            {...event, shellyID},
                            PostgresProvider.callMethod
                        )
                    ).locationIds ?? []
            });
            return matches.map((match) =>
                withLeakAttribution(match, excursion)
            );
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'alert_leak_attribution_failed'
            );
            this.logger.warn(
                'leak attribution failed for %s: %s',
                event.shellyID,
                describeError(err)
            );
            return [...matches];
        }
    }

    private async evaluateCompositeRule(
        rule: LoadedAlertRule,
        {event, resolveDevice}: EventEvaluationContext
    ): Promise<MatchResult | null> {
        if (event.kind !== 'device_status_changed') return null;
        const tree = readCompositeTree(rule.config);
        if (!tree) return null;
        const leafIds = collectLeafRuleIds(tree);
        if (leafIds.length === 0) return null;
        const device = await resolveDevice();
        if (!device) return null;
        const {deviceId} = device;
        const {rows} = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_states_for_rules',
            {
                p_organization_id: event.organizationId,
                p_rule_ids: leafIds,
                p_subject_type: 'device',
                p_subject_id: String(deviceId)
            }
        );
        const states = new Map<number, LeafState>();
        for (const raw of rows ?? []) {
            const r = raw as {rule_id?: number; active_since?: string};
            if (typeof r.rule_id !== 'number' || !r.active_since) continue;
            states.set(r.rule_id, {
                ruleId: r.rule_id,
                activeSinceMs: new Date(r.active_since).getTime()
            });
        }
        const hydrated = hydrateTree(tree, states);
        const evaluation = evaluateComposite(hydrated, Date.now());
        if (!evaluation.matched) return null;
        return synthesizeCompositeHit({
            ruleId: rule.id,
            ruleName: rule.name,
            subjectType: 'device',
            subjectId: event.shellyID,
            evaluation
        });
    }

    // RuleSweep entry: a timer-synthesized match takes the same fire path as an
    // event-driven one, so sweep alerts behave identically downstream.
    async ingestSweepMatch(
        rule: LoadedAlertRule,
        match: MatchResult
    ): Promise<void> {
        await this.fireMatch(rule, match, true);
    }

    /** Enabled rules for an org (cached) — exposed for the RuleSweep. */
    async sweepRulesFor(organizationId: string): Promise<LoadedAlertRule[]> {
        return this.rulesFor(organizationId);
    }

    scheduleInitialRuleEvaluation(input: {
        organizationId: string;
        ruleId: number;
        reason: 'create' | 'enable' | 'update';
    }): void {
        setImmediate(() => {
            void this.evaluateInitialRule(input).catch((err) => {
                this.observabilityRecorder.incrementCounter(
                    'alert_initial_eval_failed'
                );
                this.logger.error(
                    'initial alert evaluation failed org=%s rule=%d reason=%s: %s',
                    input.organizationId,
                    input.ruleId,
                    input.reason,
                    String(err)
                );
            });
        });
    }

    scheduleOrganizationRuleEvaluation(
        input: OrganizationRuleEvaluationRequest
    ): void {
        // A whole-org change can be a device replacement, which re-keys open alerts in SQL.
        if (!input.externalIds)
            this.openAlertSet.invalidateOpenAlertSet(input.organizationId);
        this.queueOrgEvaluation(input.organizationId, {
            reason: input.reason,
            externalIds: input.externalIds ? new Set(input.externalIds) : null
        });
    }

    private mergeOrgEvaluation(
        pending: OrgEvaluationRequest | undefined,
        next: OrgEvaluationRequest
    ): OrgEvaluationRequest {
        if (!pending) return next;
        if (!pending.externalIds || !next.externalIds) {
            return {reason: pending.reason, externalIds: null};
        }
        for (const id of next.externalIds) pending.externalIds.add(id);
        return pending;
    }

    private queueOrgEvaluation(
        org: string,
        request: OrgEvaluationRequest
    ): void {
        const queued = this.orgEvalQueued.get(org);
        if (queued) {
            this.observabilityRecorder.incrementCounter(
                'alert_org_eval_coalesced'
            );
            this.orgEvalQueued.set(
                org,
                this.mergeOrgEvaluation(queued, request)
            );
            return;
        }
        if (this.orgEvalInflight.peek(org)) {
            this.observabilityRecorder.incrementCounter(
                'alert_org_eval_coalesced'
            );
            this.orgEvalRerunPending.set(
                org,
                this.mergeOrgEvaluation(
                    this.orgEvalRerunPending.get(org),
                    request
                )
            );
            return;
        }
        this.orgEvalQueued.set(org, request);
        setImmediate(() => this.startQueuedOrgEvaluation(org));
    }

    private startQueuedOrgEvaluation(org: string): void {
        const request = this.orgEvalQueued.get(org);
        this.orgEvalQueued.delete(org);
        if (!request) return;
        void runInTenantScope(org, () =>
            this.runCoalescedOrgEvaluation(org, request).catch((err) => {
                if (this.isPostgresNotReady(err)) {
                    this.logger.debug(
                        'organization alert evaluation skipped org=%s reason=%s: postgres not ready',
                        org,
                        request.reason
                    );
                    return;
                }
                this.observabilityRecorder.incrementCounter(
                    'alert_org_eval_failed'
                );
                this.logger.error(
                    'organization alert evaluation failed org=%s reason=%s: %s',
                    org,
                    request.reason,
                    String(err)
                );
                logTenantEvent(
                    this.logger,
                    'error',
                    org,
                    'alert_evaluation_failed',
                    err
                );
            })
        );
    }

    private async runCoalescedOrgEvaluation(
        org: string,
        request: OrgEvaluationRequest
    ): Promise<void> {
        try {
            await this.orgEvalInflight.run(org, () =>
                this.evaluateInitialRulesForOrg(org, request)
            );
        } finally {
            const rerun = this.orgEvalRerunPending.get(org);
            if (rerun) {
                this.orgEvalRerunPending.delete(org);
                this.queueOrgEvaluation(org, rerun);
            }
        }
    }

    private isPostgresNotReady(err: unknown): boolean {
        const message = err instanceof Error ? err.message : String(err);
        return (
            message.includes('Database not ready') ||
            message.includes('callMethod called with no db stub')
        );
    }

    private initialEvaluationRun(
        organizationId: string,
        externalIds?: readonly string[]
    ): InitialEvaluationRun {
        let loaded: Promise<StatusSubjects> | undefined;
        return {
            scoped: externalIds !== undefined,
            subjects: () => {
                loaded ??= this.loadStatusSubjects(organizationId, externalIds);
                return loaded;
            }
        };
    }

    private async loadStatusSubjects(
        organizationId: string,
        externalIds?: readonly string[]
    ): Promise<StatusSubjects> {
        const live = this.liveDevicesOf(organizationId, externalIds);
        const stored = await storedDeviceSnapshots(
            organizationId,
            this.devicesRegistry,
            this.virtualDevicesReads,
            externalIds
        );
        const promoted = externalIds
            ? await this.promotedComponentsOf(
                  organizationId,
                  this.gatewayIdsOf(live, stored)
              )
            : promotedComponentsByGateway(stored);
        return {live, stored, promoted};
    }

    private liveDevicesOf(
        organizationId: string,
        externalIds?: readonly string[]
    ): LiveDevice[] {
        const devices = externalIds
            ? externalIds.flatMap(
                  (id) => this.devicesRegistry.getDevice(id) ?? []
              )
            : this.devicesRegistry.getAll();
        return devices.filter(
            (device) =>
                this.devicesEvents.getDeviceOrg(device.shellyID) ===
                organizationId
        );
    }

    private gatewayIdsOf(
        live: readonly LiveDevice[],
        stored: readonly StoredDeviceSnapshotRow[]
    ): string[] {
        const ids = new Set(live.map((device) => device.shellyID));
        for (const row of stored) {
            if (row.kind === BLUETOOTH_KIND) continue;
            if (row.external_id.startsWith('vdev_')) continue;
            ids.add(row.external_id);
        }
        return [...ids];
    }

    public async projectVirtualStatusEvents(
        sourceEvent: Extract<NormalizedEvent, {kind: 'device_status_changed'}>
    ): Promise<NormalizedEvent[]> {
        const getSourceSnapshot = (
            externalId: string
        ): SourceSnapshot | null => {
            const device = this.devicesRegistry.getDevice(externalId);
            if (device) {
                return {
                    presence: device.online ? 'online' : 'offline',
                    status: (device.status ?? null) as Record<
                        string,
                        unknown
                    > | null
                };
            }
            if (externalId === sourceEvent.shellyID) {
                return {presence: 'online', status: sourceEvent.status};
            }
            return null;
        };
        const {bindings} =
            await this.virtualDevices.projectionBindingsForSource(
                sourceEvent.organizationId,
                sourceEvent.shellyID,
                this.virtualDevices.listVirtualEntityBindings
            );
        if (bindings.length === 0) return [];
        const all = await this.virtualDevices.resolveVirtualEntityBindings(
            bindings,
            {getSourceSnapshot}
        );
        const byDevice = new Map<string, VirtualEntityResolution[]>();
        for (const entity of all) {
            const bucket = byDevice.get(entity.deviceExternalId) ?? [];
            bucket.push(entity);
            byDevice.set(entity.deviceExternalId, bucket);
        }
        const projected: NormalizedEvent[] = [];
        for (const [externalId, entities] of byDevice) {
            const componentIds = this.virtualDevices.assignVirtualComponentIds(
                entities.map((entity) => ({
                    roleKey: entity.roleKey,
                    sourceComponentKey: entity.sourceComponentKey,
                    entityType: entity.entity.type
                }))
            );
            projected.push(
                projectedVirtualStatusEvent(
                    sourceEvent.organizationId,
                    externalId,
                    entities,
                    componentIds
                )
            );
        }
        return projected;
    }

    // Same owner source as live gateway events, read in one batch for the run.
    private async promotedComponentsOf(
        organizationId: string,
        gatewayExternalIds: readonly string[]
    ): Promise<Map<string, ReadonlySet<string>>> {
        const routes =
            await this.virtualDevices.getBluetoothStatusRoutesForGateways(
                gatewayExternalIds.map((gatewayExternalId) => ({
                    organizationId,
                    gatewayExternalId,
                    inventoryVersion:
                        this.devicesEvents.getBluetoothGatewayInventoryVersion(
                            organizationId,
                            gatewayExternalId
                        )
                }))
            );
        const out = new Map<string, ReadonlySet<string>>();
        for (const gatewayExternalId of gatewayExternalIds) {
            const owned = routes.get(
                this.virtualDevices.bluetoothGatewayRouteCacheKey(
                    organizationId,
                    gatewayExternalId
                )
            );
            if (owned?.size) out.set(gatewayExternalId, new Set(owned.keys()));
        }
        return out;
    }

    private async evaluateInitialRulesForOrg(
        organizationId: string,
        request: OrgEvaluationRequest
    ): Promise<void> {
        const ids = request.externalIds;
        if (ids?.size === 0) return;
        const run = this.initialEvaluationRun(
            organizationId,
            ids ? [...ids] : undefined
        );
        for (const rule of await this.rulesFor(organizationId)) {
            await this.evaluateLoadedRuleInitialIsolated(rule, run);
        }
    }

    // One failing rule must not abort the rest of the org rerun; DB-down still does.
    private async evaluateLoadedRuleInitialIsolated(
        rule: LoadedAlertRule,
        run: InitialEvaluationRun
    ): Promise<void> {
        try {
            await this.evaluateLoadedRuleInitial(rule, run);
        } catch (err) {
            if (this.isPostgresNotReady(err)) throw err;
            this.observabilityRecorder.incrementCounter(
                'alert_org_eval_rule_failed'
            );
            this.logger.error(
                'initial evaluation failed rule=%d (%s): %s',
                rule.id,
                rule.kind,
                String(err)
            );
        }
    }

    connectRuleSweep(runner: SweepRunner | undefined): void {
        this.sweepRunner = runner;
    }

    async evaluateInitialRule(input: {
        organizationId: string;
        ruleId: number;
        reason: 'create' | 'enable' | 'update' | 'test';
    }): Promise<void> {
        const rule =
            (await this.rulesFor(input.organizationId)).find(
                (r) => r.id === input.ruleId
            ) ?? null;
        if (!rule) return;
        await this.evaluateLoadedRuleInitial(
            rule,
            this.initialEvaluationRun(input.organizationId)
        );
    }

    private async evaluateLoadedRuleInitial(
        rule: LoadedAlertRule,
        run: InitialEvaluationRun
    ): Promise<void> {
        const descriptor = ALERT_RULE_KIND_DESCRIPTOR_BY_KEY[rule.kind];
        if (!descriptor?.initialEvaluation) return;

        if (
            descriptor.evaluationMode === 'state' ||
            descriptor.evaluationMode === 'composite'
        ) {
            await this.evaluateCurrentStatusRule(rule, run.subjects);
            return;
        }

        if (
            !run.scoped &&
            (descriptor.evaluationMode === 'absence' ||
                descriptor.evaluationMode === 'window')
        ) {
            await this.sweepRunner?.(rule.organizationId, Date.now(), [
                rule.id
            ]);
        }
    }

    private async evaluateCurrentStatusRule(
        rule: LoadedAlertRule,
        subjects: () => Promise<StatusSubjects>
    ): Promise<void> {
        const evaluator = this.evaluators.getEvaluator(rule.kind);
        if (!evaluator?.triggerKinds.includes('device_status_changed')) return;

        const seen = new Set<string>();
        const fires = new PendingFires();
        const {live, stored, promoted} = await subjects();
        for (const device of live) {
            seen.add(device.shellyID);
            const promotedAway = promoted.get(device.shellyID);
            const event: NormalizedEvent = {
                kind: 'device_status_changed',
                organizationId: rule.organizationId,
                shellyID: device.shellyID,
                status: (device.status ?? {}) as Record<string, unknown>,
                device,
                ...(promotedAway ? {promotedAway} : {})
            };
            const hint = await this.logicalDeviceHint({
                organizationId: rule.organizationId,
                externalId: device.shellyID,
                device
            });
            await this.resolveFingerprint(
                rule,
                this.noDataMatchForRule(rule, device.shellyID, {})
                    .fingerprintV2,
                hint
            );
            const subject = await this.subjectForEvent(event, [rule.scope]);
            if (!matchesScope(rule.scope, subject)) continue;
            await this.evaluateStatusEvent(
                {rule, evaluator},
                event,
                hint,
                fires
            );
        }

        for (const row of stored) {
            if (seen.has(row.external_id)) continue;
            const snapshot = deviceSnapshotFromStoredRow(row);
            const hint = {deviceId: row.id, externalId: row.external_id};
            const status = snapshot.status;
            const promotedAway = promoted.get(row.external_id);
            const event: NormalizedEvent = {
                kind: 'device_status_changed',
                organizationId: rule.organizationId,
                shellyID: row.external_id,
                status,
                device: snapshot,
                ...(promotedAway ? {promotedAway} : {})
            };
            const subject = await this.subjectForEvent(event, [rule.scope]);
            if (!matchesScope(rule.scope, subject)) continue;
            if (!status || Object.keys(status).length === 0) {
                await this.markEvaluationState(
                    rule,
                    this.noDataMatchForRule(rule, row.external_id, {
                        reason: 'missing_latest_status',
                        source: 'device.list'
                    }),
                    'no_data',
                    false,
                    hint
                );
                continue;
            }
            await this.resolveFingerprint(
                rule,
                this.noDataMatchForRule(rule, row.external_id, {})
                    .fingerprintV2,
                hint
            );
            await this.evaluateStatusEvent(
                {rule, evaluator},
                event,
                hint,
                fires
            );
        }
        await fires.settled();
    }

    private async evaluateStatusEvent(
        {rule, evaluator}: RuleEvaluation,
        event: NormalizedEvent,
        hint: LogicalDeviceHint,
        fires: PendingFires
    ): Promise<void> {
        const context: EventEvaluationContext = {
            event,
            resolveDevice: async () => hint
        };
        const matches = await this.collectMatches({rule, evaluator}, context);
        if (matches.length > 0) {
            for (const match of matches) {
                if (await this.maybeScheduleStateHold(rule, match, hint))
                    continue;
                fires.add(this.fireMatch(rule, match, false, hint));
            }
            return;
        }
        if (evaluator.clearKinds?.includes('device_status_changed')) {
            await this.onClear({rule, evaluator}, context);
        }
    }

    private noDataMatchForRule(
        rule: LoadedAlertRule,
        shellyID: string,
        context: Record<string, unknown>
    ): MatchResult {
        return {
            fingerprintV2: `rule:${rule.id}:device:${shellyID}:no_data`,
            title: `${shellyID} has no data`,
            message: `Rule "${rule.name}" could not evaluate because required data is missing.`,
            subject: {type: 'device', id: shellyID},
            context: {shellyID, ...context}
        };
    }

    /** Commits queued alert fires now; shutdown calls it before the pool closes. */
    drainAlertFires(): Promise<void> {
        return this.fireWriter.drain();
    }

    // One transaction for the whole batch; every write of a fire passes its txId.
    private async writeFireBatch(
        fires: readonly QueuedFire[]
    ): Promise<Array<WrittenFire | undefined>> {
        return withPostgresTransaction(async (_txId, ctx) => {
            const written: Array<WrittenFire | undefined> = [];
            for (const fire of fires)
                written.push(await this.writeFire(fire, ctx));
            return written;
        });
    }

    // The alert row, its inbox entries, its delivery jobs and its notice time
    // commit together: after a separate commit, a lost write was never replayed,
    // because the retry reports changed=false.
    private async writeFire(
        fire: QueuedFire,
        ctx: PostgresTxContext
    ): Promise<WrittenFire | undefined> {
        const {rule, progress} = fire;
        if (
            !(await claimSystemHealthPublication(
                fire.publicationFence,
                rule.id,
                ctx.txId
            ))
        )
            return undefined;
        progress.stage = 'write';
        const instance = await this.upsertInstance(
            rule,
            fire.match,
            true,
            fire.device,
            ctx
        );
        if (!instance) return undefined;
        // Unchanged re-fire: no inbox add, no WS emit.
        const changed = rowChanged(instance);
        if (changed) {
            const kind = instance.was_created
                ? 'alert_created'
                : 'alert_updated';
            const inserted = await this.addInboxItems(rule, instance, kind, {
                userIds: fire.recipientUserIds,
                txId: ctx.txId
            });
            // Leaves the database, so it must not run if the commit fails.
            ctx.onCommit(() => this.emitInsertedInboxItems(inserted));
        }
        const deliver = shouldDeliverAfterCooldown(
            rule,
            instance,
            this.notifiedFallback.getNotifiedFallbackMs(
                this.identityOf(instance)
            )
        );
        if (deliver) {
            progress.stage = 'route';
            await this.router.routeAlertNotification({rule, instance, tx: ctx});
            progress.stage = 'record';
            await this.recordNotified(instance, ctx);
        }
        return {instance, changed, deliver};
    }

    // The caller logs the error; this counts each failed attempt once, by the
    // step that threw. Failures after the commit are not fire failures.
    private async fireMatch(
        rule: LoadedAlertRule,
        match: MatchResult,
        isCanonical = false,
        device?: LogicalDeviceHint
    ): Promise<void> {
        const progress: FireProgress = {stage: 'prepare'};
        try {
            await this.fireMatchSteps(
                rule,
                match,
                isCanonical,
                device,
                progress
            );
        } catch (err) {
            if (progress.stage !== 'committed') {
                this.observabilityRecorder.incrementLabeledCounter(
                    'alert_fire_failed',
                    {
                        stage: progress.stage
                    }
                );
            }
            throw err;
        }
    }

    private async fireMatchSteps(
        rule: LoadedAlertRule,
        match: MatchResult,
        isCanonical: boolean,
        device: LogicalDeviceHint | undefined,
        progress: FireProgress
    ): Promise<void> {
        // Outside its hours the rule stays quiet. Gated here, not at dispatch, so
        // evaluators still see every event and keep their baselines — and so a
        // recovery can still clear an alert raised inside the window (onClear does
        // not come through here).
        if (!ruleIsActiveAt(rule.activeWindow, new Date())) {
            this.observabilityRecorder.incrementCounter(
                'alert_fire_suppressed_by_active_window'
            );
            return;
        }
        const enrichedMatch = await enrichVirtualAlertMatch(
            rule.organizationId,
            match
        );
        const templatedMatch = applyRuleTemplates(rule, enrichedMatch);
        // Canonicalized and recipients read before the transaction opens: a read
        // on a second connection while the transaction is held costs a pool slot,
        // and a full pool of such transactions waits on itself.
        const canonicalMatch = isCanonical
            ? templatedMatch
            : await canonicalizeAlertMatch(
                  rule.organizationId,
                  rule.id,
                  templatedMatch,
                  device
              );
        const stateKey = this.alertTransitionKey(
            rule.organizationId,
            rule.id,
            canonicalMatch.fingerprintV2
        );
        const known = this.readAlertState(stateKey);
        if (
            !this.fenceScope.currentSystemHealthPublicationFence() &&
            known?.open &&
            !known.latched &&
            known.request === this.upsertRequestKey(rule, canonicalMatch) &&
            !this.repeatNoticeMayBeDue(rule, canonicalMatch.fingerprintV2)
        ) {
            // Same request on a known open alert: the database would not change.
            this.observabilityRecorder.incrementCounter(
                'alert_fire_unchanged_skipped'
            );
            await this.scheduleMotionClearIfApplicable(
                rule,
                match.fingerprintV2
            );
            return;
        }
        const recipientUserIds = await this.ruleRecipientUsers(rule);
        progress.stage = 'write';
        const written = await this.fireWriter.write(stateKey, {
            publicationFence:
                this.fenceScope.currentSystemHealthPublicationFence(),
            rule,
            match: canonicalMatch,
            device,
            recipientUserIds,
            progress
        });
        progress.stage = 'committed';
        if (!written) return;
        const {instance, changed, deliver} = written;
        if (deliver) {
            await this.disableIfTriggerOnce(rule);
        } else {
            this.observabilityRecorder.incrementCounter(
                'alert_delivery_suppressed_by_cooldown'
            );
        }
        if (changed) {
            this.emitAlertWs(
                instance.was_created ? 'Alert.Created' : 'Alert.Updated',
                instance
            );
        }
        await this.scheduleMotionClearIfApplicable(rule, match.fingerprintV2);
    }

    // An unchanged re-fire can only notify once its cooldown has passed; an
    // unknown last notice time sends it to the database to find out.
    private repeatNoticeMayBeDue(
        rule: LoadedAlertRule,
        fingerprint: string
    ): boolean {
        if (rule.cooldownSec <= 0) return false;
        const last = this.notifiedFallback.getNotifiedFallbackMs({
            ruleId: rule.id,
            fingerprint
        });
        return (
            last === undefined || Date.now() - last >= rule.cooldownSec * 1000
        );
    }

    /**
     * "Tell me once, then stop."
     *
     * Runs after the notification, never before: a rule that disabled itself and
     * then failed to deliver would be silently spent. The write is best effort —
     * a rule that notified is a rule that did its job, and an error here must not
     * fail the evaluation pass or hold up the rest of the fleet.
     */
    async disableIfTriggerOnce(rule: LoadedAlertRule): Promise<void> {
        if (!rule.triggerOnce) return;
        try {
            await PostgresProvider.callMethod(
                'notifications.fn_alert_rule_update',
                {
                    p_organization_id: rule.organizationId,
                    p_id: rule.id,
                    p_enabled: false
                }
            );
            this.observabilityRecorder.incrementCounter(
                'alert_rule_disabled_after_trigger_once'
            );
            this.logger.info(
                'rule %d disabled after firing once as configured',
                rule.id
            );
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'alert_trigger_once_disable_errors'
            );
            this.logger.error(
                'could not disable trigger-once rule %d: %s',
                rule.id,
                String(err)
            );
        }
    }

    private identityOf(instance: UpsertedInstance): AlertIdentity {
        return {ruleId: instance.rule_id, fingerprint: instance.fingerprint};
    }

    // In the alert transaction: a process that sees the delivery also sees the
    // notice time, so a re-fire elsewhere waits out the cooldown.
    private async recordNotified(
        instance: UpsertedInstance,
        tx: PostgresTxContext
    ): Promise<void> {
        await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_record_notification',
            {p_id: instance.id},
            tx.txId
        );
        // A later re-fire may land on a brand new row, so the identity-keyed
        // memory has to hold the time too.
        const identity = this.identityOf(instance);
        tx.onCommit(() =>
            this.notifiedFallback.recordNotifiedFallback(identity)
        );
    }

    // Defer device_offline fire by offlineForSec; cancelled on device_online
    // within the window. Returns true when deferral was scheduled.
    private async maybeDeferOfflineFire(
        rule: LoadedAlertRule,
        event: NormalizedEvent,
        _match: MatchResult,
        device?: LogicalDeviceHint
    ): Promise<boolean> {
        if (rule.kind !== 'device_offline') return false;
        if (event.kind !== 'device_offline') return false;
        const seconds = offlineForSecOf(rule);
        if (seconds === null) return false;
        const runAt = new Date(Date.now() + seconds * 1000);
        try {
            const logical =
                device ??
                (await this.logicalDeviceHint({
                    organizationId: rule.organizationId,
                    externalId: event.shellyID,
                    device: event.device
                }));
            await this.outbox.enqueueOfflineFire(
                {
                    organizationId: rule.organizationId,
                    ruleId: rule.id,
                    deviceId: logical.deviceId
                },
                runAt
            );
            return true;
        } catch (err) {
            this.logger.error(
                'enqueueOfflineFire failed rule=%d device=%s — firing immediately: %s',
                rule.id,
                event.shellyID,
                String(err)
            );
            return false;
        }
    }

    // Runs when a deferred device_offline fire elapses.
    private async normalizeOfflineFirePayload(
        payload: OfflineFireTaskPayload
    ): Promise<OfflineFirePayload> {
        if ('deviceId' in payload) return payload;
        return {
            organizationId: payload.organizationId,
            ruleId: payload.ruleId,
            deviceId: await resolveLogicalDeviceId(
                payload.organizationId,
                payload.shellyID
            )
        };
    }

    async handleOfflineFire(rawPayload: OfflineFireTaskPayload): Promise<void> {
        const payload = await this.normalizeOfflineFirePayload(rawPayload);
        const externalId = await findCurrentDeviceExternalId(
            payload.organizationId,
            payload.deviceId
        );
        if (!externalId) return;
        const rule =
            (await this.rulesFor(payload.organizationId)).find(
                (r) => r.id === payload.ruleId
            ) ?? null;
        if (!rule) return;
        if (rule.kind !== 'device_offline') return;
        // Same judgement as the sweep: a device heard again, or one still inside
        // its sleep or quiet time, does not fire; the sweep reschedules the latter.
        const [row] = await storedDevicePresence(
            payload.organizationId,
            PostgresProvider,
            [externalId]
        );
        if (!row) return;
        const live = this.devicesRegistry.getDevice(externalId);
        const offlineForSec = offlineForSecOf(rule);
        const reach = deviceReachability({
            row,
            live,
            bluetooth: (
                await bluetoothDevicesForPresence(
                    payload.organizationId,
                    [row],
                    this.virtualDevicesReads
                )
            ).get(externalId),
            collector: this.devicesRegistry,
            virtualDevicesReads: this.virtualDevicesReads,
            devicesReads: this.devicesReads,
            offlineForSec,
            now: Date.now()
        });
        if (reach.state !== 'offline') return;
        const match = buildDeviceOfflineMatch(
            rule.id,
            rule.name,
            externalId,
            row.name ?? (live?.info?.name as string | undefined),
            {
                offlineForSec: offlineForSec ?? undefined,
                offlineSince: new Date(reach.lastSeenMs).toISOString(),
                reason: reach.reason,
                source: 'presence_store'
            }
        );
        await this.fireMatch(rule, match, false, {
            deviceId: payload.deviceId,
            externalId
        });
    }

    // Motion rarely publishes "clear" — schedule auto-resolve when rule.autoResolve
    // is on. jobKeyMode: replace lets re-triggers extend the window without stacking.
    // Opt-in backend timer; device state is source of truth otherwise.
    private async scheduleMotionClearIfApplicable(
        rule: LoadedAlertRule,
        fingerprint: string
    ): Promise<void> {
        if (rule.kind !== 'motion_detected' || !rule.autoResolve) return;
        const seconds = motionClearTimeoutSec(rule.config);
        if (seconds === null) return;
        const runAt = new Date(Date.now() + seconds * 1000);
        try {
            await this.outbox.enqueueMotionClear(
                {
                    organizationId: rule.organizationId,
                    ruleId: rule.id,
                    fingerprint
                },
                runAt
            );
        } catch (err) {
            this.logger.error(
                'motion clear enqueue failed for rule %d: %s',
                rule.id,
                String(err)
            );
        }
    }

    /** Fires when a scheduled motion_clear task runs — resolves the alert. */
    private async handleMotionClear(params: {
        organizationId: string;
        ruleId: number;
        fingerprint: string;
    }): Promise<void> {
        const key = this.alertTransitionKey(
            params.organizationId,
            params.ruleId,
            params.fingerprint
        );
        await this.fireWriter.settled(key);
        // Already known closed (resolved by the device or a sweep): nothing to write.
        if (this.readAlertState(key)?.open === false) {
            this.observabilityRecorder.incrementCounter(
                'alert_resolution_normal_transition_suppressed_total'
            );
            return;
        }
        this.observabilityRecorder.incrementCounter(
            'alert_resolution_calls_total'
        );
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_auto_resolve',
            {
                p_organization_id: params.organizationId,
                p_rule_id: params.ruleId,
                p_fingerprint_v2: params.fingerprint
            }
        );
        const instance = result?.rows?.[0] as UpsertedInstance | undefined;
        this.rememberClosedAlertInstance(
            params.organizationId,
            params.ruleId,
            params.fingerprint
        );
        this.noteWrittenInstance({...params, instance});
        if (!instance) return;
        this.publishAlertStateChanged(
            params.organizationId,
            this.alertTransitionKey(
                params.organizationId,
                params.ruleId,
                params.fingerprint
            )
        );
        this.observabilityRecorder.incrementCounter(
            'alert_resolution_transitions_total'
        );
        const rule =
            (await this.rulesFor(params.organizationId)).find(
                (r) => r.id === params.ruleId
            ) ?? null;
        if (rule) {
            await this.addResolvedInboxItems(rule, instance);
            await this.router.routeAlertNotification({rule, instance});
        }
        this.emitAlertWs('Alert.Resolved', instance);
    }

    private forSecOf(rule: LoadedAlertRule): number | null {
        const v = rule.config.forSec;
        return typeof v === 'number' && v > 0 ? v : null;
    }

    // Live state of the open instance for this fingerprint, undefined when none is open.
    // The org set answers "none open"; an open one is read, since its state decides the hold.
    private async openInstanceState(
        rule: LoadedAlertRule,
        fingerprintV2: string
    ): Promise<string | undefined> {
        const scope = {organizationId: rule.organizationId, ruleId: rule.id};
        const known = await this.openAlertSet.lookupOpenAlert(
            scope,
            fingerprintV2
        );
        if (known.kind === 'closed') return undefined;
        const row = await this.readOpenInstanceForEvent(scope, fingerprintV2);
        return row?.state;
    }

    // A rule edit closes in-flight reads; a one-time clear such as device_online
    // would be lost, so read once more while the rule still exists.
    private async readOpenInstanceForEvent(
        scope: OpenInstanceScope,
        fingerprint: string
    ): Promise<OpenInstanceRow | undefined> {
        try {
            return await this.readBatches.readOpenInstance(scope, fingerprint);
        } catch (err) {
            if (!(err instanceof AlertReadAbortedError)) throw err;
            return this.rereadAbortedOpenInstance(scope, fingerprint, err);
        }
    }

    private async rereadAbortedOpenInstance(
        scope: OpenInstanceScope,
        fingerprint: string,
        aborted: AlertReadAbortedError
    ): Promise<OpenInstanceRow | undefined> {
        if (!this.started) throw aborted;
        const rules = await this.rulesFor(scope.organizationId);
        if (!rules.some((rule) => rule.id === scope.ruleId)) throw aborted;
        return this.readBatches.readOpenInstance(scope, fingerprint);
    }

    // Defer the fire until the state has held forSec. Schedules only on entering
    // the target, so repeated status updates don't reset the timer. Returns true
    // when a hold is pending (so the caller suppresses the immediate fire).
    private async maybeScheduleStateHold(
        rule: LoadedAlertRule,
        match: MatchResult,
        deviceHint?: LogicalDeviceHint
    ): Promise<boolean> {
        if (
            rule.kind !== 'component_state' &&
            rule.kind !== 'component_threshold'
        ) {
            return false;
        }
        const forSec = this.forSecOf(rule);
        if (forSec === null) return false;
        const ctx = match.context ?? {};
        const {component, field, shellyID} = ctx;
        if (
            typeof component !== 'string' ||
            typeof field !== 'string' ||
            typeof shellyID !== 'string'
        ) {
            return false;
        }
        // The match's shellyID is not always the event's own device — a virtual device's
        // status carries its source's id, and a component rule matches on that. When it
        // differs, the device is still in DeviceCollector's Map, so ask the Map rather
        // than the database. Asking with no device at all made this the busiest remaining
        // caller of fn_resolve_device_id: 8,190 queries in 120 seconds, because
        // component_threshold and component_state with a forSec are the dominant rule
        // kinds here and every one of them lands on this line.
        const device =
            deviceHint?.externalId === shellyID
                ? deviceHint
                : await this.logicalDeviceHint({
                      organizationId: rule.organizationId,
                      externalId: shellyID,
                      device:
                          this.devicesRegistry.getDevice(shellyID) ?? undefined
                  });
        const canonicalMatch = await canonicalizeAlertMatch(
            rule.organizationId,
            rule.id,
            match,
            device
        );
        if (this.stateHoldPending.has(canonicalMatch.fingerprintV2))
            return true;
        // The hold map forgets a fired key, so only the row tells a first entry from a repeat.
        if (
            alertAlreadyFiring(
                await this.openInstanceState(rule, canonicalMatch.fingerprintV2)
            )
        ) {
            return false;
        }
        await this.markEvaluationState(
            rule,
            {
                ...canonicalMatch,
                title: `${canonicalMatch.title} pending`,
                message: `${canonicalMatch.message} Waiting ${forSec} seconds before firing.`,
                context: {
                    ...(canonicalMatch.context ?? {}),
                    pendingReason: 'forSec',
                    requiredForSec: forSec,
                    pendingSince: new Date().toISOString()
                }
            },
            'pending',
            true
        );
        const payload: StateHoldPayload = {
            organizationId: rule.organizationId,
            ruleId: rule.id,
            deviceId: device.deviceId,
            component,
            field,
            fingerprintV2: canonicalMatch.fingerprintV2,
            equals: rule.config.equals as boolean | string | number
        };
        this.stateHoldPending.set(canonicalMatch.fingerprintV2, payload);
        await this.outbox.enqueueStateHold(
            payload,
            new Date(Date.now() + forSec * 1000)
        );
        return true;
    }

    // Cancel a pending hold when the state leaves target before forSec elapses.
    private async cancelStateHoldForFingerprint(
        rule: LoadedAlertRule,
        fp: string,
        device: LogicalDeviceHint
    ): Promise<void> {
        const canonical = await canonicalAlertFingerprint(
            rule.organizationId,
            rule.id,
            fp,
            device
        );
        const payload = this.stateHoldPending.get(canonical);
        if (!payload) return;
        this.stateHoldPending.delete(canonical);
        await this.outbox.cancelStateHold(
            payload.ruleId,
            payload.deviceId,
            payload.component,
            payload.field
        );
    }

    private async normalizeStateHoldPayload(
        payload: StateHoldTaskPayload
    ): Promise<StateHoldPayload> {
        if ('deviceId' in payload) return payload;
        return {
            organizationId: payload.organizationId,
            ruleId: payload.ruleId,
            deviceId: await resolveLogicalDeviceId(
                payload.organizationId,
                payload.shellyID
            ),
            component: payload.component,
            field: payload.field,
            fingerprintV2: payload.fingerprintV2,
            equals: payload.equals,
            attempt: payload.attempt
        };
    }

    // Re-checks the live state still holds before firing, so a missed cancel or a
    // flap during the window can never produce a false fire. Exported as the
    // OutboxWorker hold handler (registered at start).
    // The device a hold re-checks: the live one, else the stored snapshot the
    // sweep and the preview use. A promoted BLU device or a composed device is
    // never live, and "door open for 5 minutes" must still fire for it.
    private async deviceForHold(
        organizationId: string,
        externalId: string
    ): Promise<LiveDevice | undefined> {
        const live = this.devicesRegistry.getDevice(externalId);
        if (live) return live;
        const [row] = await storedDeviceSnapshots(
            organizationId,
            this.devicesRegistry,
            this.virtualDevicesReads,
            [externalId]
        );
        if (!row) return undefined;
        const snapshot = deviceSnapshotFromStoredRow(row);
        return Object.keys(snapshot.status ?? {}).length > 0
            ? snapshot
            : undefined;
    }

    async handleStateHold(rawPayload: StateHoldTaskPayload): Promise<void> {
        const payload = await this.normalizeStateHoldPayload(rawPayload);
        const externalId = await findCurrentDeviceExternalId(
            payload.organizationId,
            payload.deviceId
        );
        if (!externalId) return;
        const rawFingerprint =
            payload.fingerprintV2 ??
            fieldFingerprintV2({
                ruleId: payload.ruleId,
                subjectType: 'device',
                subjectId: String(payload.deviceId),
                component: payload.component,
                field: payload.field
            });
        const fp = await canonicalAlertFingerprint(
            payload.organizationId,
            payload.ruleId,
            rawFingerprint,
            {deviceId: payload.deviceId, externalId}
        );
        this.stateHoldPending.delete(fp);
        const rule =
            (await this.rulesFor(payload.organizationId)).find(
                (r) => r.id === payload.ruleId
            ) ?? null;
        if (!rule) return;
        const device = await this.deviceForHold(
            payload.organizationId,
            externalId
        );
        if (!device) {
            const {retry, nextAttempt} = stateHoldDeviceRetry(
                payload.attempt,
                this.STATE_HOLD_MAX_DEVICE_RETRIES
            );
            if (retry) {
                await this.outbox.enqueueStateHold(
                    {...payload, attempt: nextAttempt},
                    new Date(Date.now() + this.STATE_HOLD_DEVICE_RETRY_MS)
                );
            } else {
                await this.markEvaluationState(
                    rule,
                    {
                        fingerprintV2: fp,
                        title: `${externalId} has no data`,
                        message: `Rule "${rule.name}" could not evaluate because required data is missing.`,
                        subject: {type: 'device', id: String(payload.deviceId)},
                        context: {
                            shellyID: externalId,
                            reason: 'device_missing_for_hold',
                            component: payload.component,
                            field: payload.field
                        }
                    },
                    'no_data',
                    true
                );
            }
            return;
        }
        const evaluator = this.evaluators.getEvaluator(rule.kind);
        if (!evaluator) return;
        const event: NormalizedEvent = {
            kind: 'device_status_changed',
            organizationId: payload.organizationId,
            shellyID: externalId,
            status: device.status as Record<string, unknown>,
            device
        };
        const matches = await Promise.all(
            (
                await this.collectMatches(
                    {rule, evaluator},
                    this.eventEvaluationContext(event)
                )
            ).map((match) =>
                canonicalizeAlertMatch(rule.organizationId, rule.id, match, {
                    deviceId: payload.deviceId,
                    externalId
                })
            )
        );
        const match = matches.find(
            (candidate) => candidate.fingerprintV2 === fp
        );
        if (!match) {
            await this.resolveFingerprint(rule, fp, {
                deviceId: payload.deviceId,
                externalId
            });
            return;
        }
        await this.fireMatch(
            rule,
            {
                ...match,
                context: {
                    ...(match.context ?? {}),
                    heldForSec: this.forSecOf(rule) ?? undefined
                }
            },
            true
        );
    }

    private async onClear(
        {rule, evaluator}: RuleEvaluation,
        context: EventEvaluationContext
    ): Promise<void> {
        const {event, resolveDevice} = context;
        await this.cancelPendingOfflineFireIfApplicable(rule, context);
        const matches = this.clearMatches(evaluator, event, rule);
        if (matches.length === 0) return;
        if (!rule.autoResolve && this.stateHoldPending.size === 0) return;
        const device = await resolveDevice();
        for (const {fingerprintV2} of matches) {
            if (device) {
                await this.cancelStateHoldForFingerprint(
                    rule,
                    fingerprintV2,
                    device
                );
            }
        }
        if (!rule.autoResolve) return;
        for (const {fingerprintV2, cleared} of matches) {
            await this.resolveAlertFingerprint({
                rule,
                fingerprintV2,
                device,
                cleared
            });
        }
    }

    // All recovered subjects; falls back to the single matchClear.
    private clearMatches(
        evaluator: Evaluator,
        event: NormalizedEvent,
        rule: LoadedAlertRule
    ): readonly ClearMatch[] {
        const all = evaluator.matchClearAll?.(event, rule);
        if (all) return all;
        const single = evaluator.matchClear?.(event, rule);
        return single ? [single] : [];
    }

    async resolveFingerprint(
        rule: LoadedAlertRule,
        fingerprintV2: string,
        device?: LogicalDeviceHint
    ): Promise<void> {
        return this.resolveAlertFingerprint({rule, fingerprintV2, device});
    }

    createSweepAlertResolver(
        rule: LoadedAlertRule,
        options: {deferReads?: boolean} = {}
    ) {
        const reads = this.readBatches.open({
            organizationId: rule.organizationId,
            ruleId: rule.id
        });
        return {
            assertActive: () => reads.assertActive(),
            close: () => reads.close(),
            dispatch: () => reads.dispatch(),
            prepare: (fingerprintV2: string, device?: LogicalDeviceHint) =>
                this.prepareAlertResolution({
                    rule,
                    fingerprintV2,
                    device,
                    reads,
                    deferDispatch: options.deferReads === true
                }),
            resolvePrepared: (prepared: PreparedAlertResolution) =>
                this.completeAlertResolution(prepared, reads),
            resolve: (fingerprintV2: string, device?: LogicalDeviceHint) =>
                this.resolveAlertFingerprint({
                    rule,
                    fingerprintV2,
                    device,
                    reads
                })
        };
    }

    private async resolveAlertFingerprint({
        rule,
        fingerprintV2,
        device,
        reads,
        cleared
    }: AlertResolutionRequest): Promise<void> {
        const prepared = await this.prepareAlertResolution({
            rule,
            fingerprintV2,
            device,
            reads,
            cleared
        });
        await this.completeAlertResolution(prepared, reads);
    }

    private async prepareAlertResolution({
        rule,
        fingerprintV2,
        device,
        reads,
        cleared,
        deferDispatch = false
    }: AlertResolutionRequest & {
        deferDispatch?: boolean;
    }): Promise<PreparedAlertResolution> {
        reads?.assertActive();
        const persistedFingerprint = await canonicalAlertFingerprint(
            rule.organizationId,
            rule.id,
            fingerprintV2,
            device
        );
        const open = this.alertFingerprintIsOpen({
            organizationId: rule.organizationId,
            ruleId: rule.id,
            fingerprint: persistedFingerprint,
            reads,
            deferDispatch
        });
        // The wave may dispatch before completion attaches its await.
        void open.catch(() => undefined);
        return {
            rule,
            persistedFingerprint,
            open,
            cleared,
            publicationFence:
                this.fenceScope.currentSystemHealthPublicationFence()
        };
    }

    private async completeAlertResolution(
        prepared: PreparedAlertResolution,
        reads?: OpenInstanceReadBatch
    ): Promise<void> {
        const {rule, persistedFingerprint} = prepared;
        const key = this.alertTransitionKey(
            rule.organizationId,
            rule.id,
            persistedFingerprint
        );
        // A fire of this alert still in the writer is older than this clear.
        await this.fireWriter.settled(key);
        reads?.assertActive();
        if (
            !(await prepared.open) &&
            !this.knownOpen(key) &&
            !prepared.publicationFence
        ) {
            this.observabilityRecorder.incrementCounter(
                'alert_resolution_normal_transition_suppressed_total'
            );
            return;
        }
        reads?.assertActive();
        await this.alertResolutionFlights.run(key, async () => {
            reads?.assertActive();
            this.observabilityRecorder.incrementCounter(
                'alert_resolution_calls_total'
            );
            if (rule.kind === 'system_health') {
                await this.resolveSystemHealthTransaction(prepared, key);
                return;
            }
            const result = await PostgresProvider.callMethod(
                'notifications.fn_alert_instance_auto_resolve',
                {
                    p_organization_id: rule.organizationId,
                    p_rule_id: rule.id,
                    p_fingerprint_v2: persistedFingerprint,
                    p_context: prepared.cleared
                        ? JSON.stringify(prepared.cleared)
                        : null
                }
            );
            const instance = result?.rows?.[0] as UpsertedInstance | undefined;
            this.rememberClosedAlertInstance(
                rule.organizationId,
                rule.id,
                persistedFingerprint
            );
            this.noteWrittenInstance({
                organizationId: rule.organizationId,
                ruleId: rule.id,
                fingerprint: persistedFingerprint,
                instance
            });
            if (!instance) return;
            this.publishAlertStateChanged(rule.organizationId, key);
            this.observabilityRecorder.incrementCounter(
                'alert_resolution_transitions_total'
            );
            if (this.isSilentEvaluationLifecycle(instance)) {
                this.emitAlertWs('Alert.Resolved', instance);
                return;
            }
            await this.addResolvedInboxItems(rule, instance);
            await this.router.routeAlertNotification({rule, instance});
            this.emitAlertWs('Alert.Resolved', instance);
        });
    }

    private async resolveSystemHealthTransaction(
        prepared: PreparedAlertResolution,
        key: string
    ): Promise<void> {
        const {rule, persistedFingerprint} = prepared;
        const userIds = await this.ruleRecipientUsers(rule);
        await withPostgresTransaction(async (txId, tx) => {
            if (
                !(await claimSystemHealthPublication(
                    prepared.publicationFence,
                    rule.id,
                    txId
                ))
            )
                return;
            const result = await PostgresProvider.callMethod(
                'notifications.fn_alert_instance_auto_resolve',
                {
                    p_organization_id: rule.organizationId,
                    p_rule_id: rule.id,
                    p_fingerprint_v2: persistedFingerprint,
                    p_context: prepared.cleared
                        ? JSON.stringify(prepared.cleared)
                        : null
                },
                txId
            );
            const instance = result?.rows?.[0] as UpsertedInstance | undefined;
            tx.onCommit(() => {
                this.rememberClosedAlertInstance(
                    rule.organizationId,
                    rule.id,
                    persistedFingerprint
                );
                this.noteWrittenInstance({
                    organizationId: rule.organizationId,
                    ruleId: rule.id,
                    fingerprint: persistedFingerprint,
                    instance
                });
            });
            if (!instance) return;
            const silent = this.isSilentEvaluationLifecycle(instance);
            if (!silent) {
                const inserted = await this.addInboxItems(
                    rule,
                    instance,
                    'alert_resolved',
                    {userIds, txId}
                );
                tx.onCommit(() => this.emitInsertedInboxItems(inserted));
                await this.router.routeAlertNotification({rule, instance, tx});
            }
            tx.onCommit(() => {
                this.publishAlertStateChanged(rule.organizationId, key);
                this.observabilityRecorder.incrementCounter(
                    'alert_resolution_transitions_total'
                );
                this.emitAlertWs('Alert.Resolved', instance);
            });
        });
    }

    private async alertFingerprintIsOpen({
        organizationId,
        ruleId,
        fingerprint,
        reads,
        deferDispatch = false
    }: {
        organizationId: string;
        ruleId: number;
        fingerprint: string;
        reads?: OpenInstanceReadBatch;
        deferDispatch?: boolean;
    }): Promise<boolean> {
        const key = this.alertTransitionKey(
            organizationId,
            ruleId,
            fingerprint
        );
        const cached = this.readAlertState(key);
        if (cached) {
            this.observabilityRecorder.incrementCounter(
                'alert_transition_state_cache_hits_total'
            );
            return cached.open;
        }
        this.observabilityRecorder.incrementCounter(
            'alert_transition_state_cache_misses_total'
        );

        // A sweep wave queues its reads before it dispatches, so it must not wait.
        const scope = {organizationId, ruleId};
        const known = reads
            ? this.openAlertSet.peekOpenAlert(scope, fingerprint)
            : await this.openAlertSet.lookupOpenAlert(scope, fingerprint);
        if (known.kind !== 'unknown') {
            // A local transition that landed during the load is newer than it.
            return this.readAlertState(key)?.open ?? known.kind === 'open';
        }

        if (reads) {
            const row = await (deferDispatch
                ? reads.queue(fingerprint)
                : reads.read(fingerprint));
            // A local transition that landed during the batch is newer than it.
            return this.settleAlertRead(
                key,
                scope,
                fingerprint,
                row !== undefined
            );
        }

        return this.alertTransitionLoads.run(key, async () => {
            const open =
                (await this.readOpenInstanceForEvent(
                    {organizationId, ruleId},
                    fingerprint
                )) !== undefined;
            // A local fire or resolve can land while the read is in flight.
            // Prefer that newer transition over the older read result.
            return this.settleAlertRead(key, scope, fingerprint, open);
        });
    }

    // The shared ending of an open-state read: a newer local transition wins, else the read is remembered.
    private settleAlertRead(
        key: string,
        {organizationId, ruleId}: {organizationId: string; ruleId: number},
        fingerprint: string,
        open: boolean
    ): boolean {
        const newer = this.readAlertState(key);
        if (newer) return newer.open;
        if (open) {
            this.rememberOpenAlertInstance(organizationId, ruleId, fingerprint);
        } else {
            this.rememberClosedAlertInstance(
                organizationId,
                ruleId,
                fingerprint
            );
        }
        return open;
    }

    __resetAlertTransitionStateForTests(): void {
        this.alertInstanceTransitionState.clear();
        this.openAlertSet.clearOpenAlertSet();
    }

    private isSilentEvaluationLifecycle(instance: UpsertedInstance): boolean {
        const state = instance.context?.lifecycleState;
        return (
            state === 'pending' ||
            state === 'recovering' ||
            state === 'no_data' ||
            state === 'evaluation_error'
        );
    }

    // device_online cancels pending offline-fire for the (rule, device) pair.
    // Runs independent of autoResolve so brief flaps never fire.
    private async cancelPendingOfflineFireIfApplicable(
        rule: LoadedAlertRule,
        {event, resolveDevice}: EventEvaluationContext
    ): Promise<void> {
        if (rule.kind !== 'device_offline') return;
        if (event.kind !== 'device_online') return;
        if (offlineForSecOf(rule) === null) return;
        const device = await resolveDevice();
        if (!device) return;
        const jobKey = offlineFireJobKey(rule.id, device.deviceId);
        if (
            !(await this.openAlertSet.offlineFireMayBePending(
                rule.organizationId,
                jobKey
            ))
        )
            return;
        await this.outbox.cancelOfflineFire(rule.id, device.deviceId);
    }

    private async loadGroupAlerts(
        alertIds: readonly number[]
    ): Promise<GroupAlertRow[]> {
        if (alertIds.length === 0) return [];
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_get_batch_v2',
            {p_alert_ids: alertIds}
        );
        return (result?.rows ?? []) as GroupAlertRow[];
    }

    private async loadDeliveryJobsForGroup(
        alertIds: readonly number[],
        endpointId: number
    ): Promise<DeliveryJobReference[]> {
        if (alertIds.length === 0) return [];
        const result = await PostgresProvider.callMethod(
            'notifications.fn_delivery_job_for_group',
            {p_alert_ids: alertIds, p_endpoint_id: endpointId}
        );
        return (result?.rows ?? []) as DeliveryJobReference[];
    }

    // Resolve each rule's message template once (cached) for a flush batch.
    private async resolveTemplatesForRules(
        organizationId: string,
        rules: LoadedAlertRule[]
    ): Promise<Map<number, ResolvedMessageTemplate | null>> {
        const out = new Map<number, ResolvedMessageTemplate | null>();
        for (const rule of rules) {
            if (rule.templateId == null) continue;
            out.set(
                rule.id,
                await this.messageTemplateResolver.resolveMessageTemplate(
                    organizationId,
                    rule.templateId
                )
            );
        }
        return out;
    }

    private async loadFlushBatch(groupId: number): Promise<FlushBatch | null> {
        const flushResult = await PostgresProvider.callMethod(
            'notifications.fn_delivery_group_flush_load',
            {p_group_id: groupId}
        );
        const rows = (flushResult?.rows ?? []) as GroupFlushRow[];
        if (rows.length === 0) return null;

        const allAlertIds = Array.from(
            new Set(rows.flatMap((r) => r.alert_ids))
        );
        const organizationId = rows[0].organization_id;
        const loadedAlerts = await this.loadGroupAlerts(allAlertIds);
        const alertRows = keepGroupOrgAlerts(loadedAlerts, organizationId);
        if (alertRows.length === 0) return null;
        const profile =
            await organization.getOrganizationProfile(organizationId);
        const rules = await this.rulesFor(organizationId);
        const ruleById = new Map(rules.map((r) => [r.id, r]));
        const alertById = new Map(alertRows.map((a) => [a.id, a]));

        // Pre-resolve each distinct rule's message template once (cached) so the
        // sync payloadFor can attach it; delivery renders it per channel.
        const templateByRuleId = await this.resolveTemplatesForRules(
            organizationId,
            rules
        );

        // Each alert renders against its own rule's templates.
        const payloadFor = (alertId: number): DeliveryPayload | null => {
            const a = alertById.get(alertId);
            if (!a) return null;
            const rule = ruleById.get(a.rule_id);
            if (!rule) return null;
            const payload = buildAlertPayload(rule, a, {
                locale: profile.localeDefault,
                timeZone: profile.timezoneDefault
            });
            payload.template = templateByRuleId.get(rule.id) ?? null;
            return payload;
        };
        return {rows, payloadFor};
    }

    private async enqueueRowJobs(
        row: GroupFlushRow,
        payloadFor: (id: number) => DeliveryPayload | null
    ): Promise<void> {
        const payloads = row.alert_ids
            .map(payloadFor)
            .filter((p): p is DeliveryPayload => p !== null);
        if (payloads.length === 0) return;
        const sendable = payloads
            .map((p) => p.alertId)
            .filter((id): id is number => id !== null);
        const jobs = await this.loadDeliveryJobsForGroup(
            sendable,
            row.endpoint_id
        );
        if (jobs.length === 0) return;
        const envelope = buildEnvelope(payloads);
        const organizationId = payloads[0].organizationId;
        for (const job of jobs) {
            await this.enqueueSendOrAbort(job, envelope, organizationId);
        }
    }

    private async enqueueSendOrAbort(
        job: DeliveryJobReference,
        envelope: DeliveryPayload,
        organizationId: string
    ): Promise<void> {
        try {
            await this.outbox.enqueueSend({
                deliveryJobId: job.id,
                message: envelope
            });
        } catch (err) {
            await this.abortJobAfterFlushEnqueueFailure(
                job,
                organizationId,
                err
            );
        }
    }

    // Flush enqueue uses graphile-worker.addJob; if that throws, the
    // delivery_job row stays in 'queued' with no graphile task to claim it
    // (and the surrounding markFlushAndReschedule will move the group's
    // state machine past this bucket). Mark the row failed so it surfaces
    // in the UI instead of becoming an orphan.
    private async abortJobAfterFlushEnqueueFailure(
        job: DeliveryJobReference,
        organizationId: string,
        cause: unknown
    ): Promise<void> {
        const reason = `group flush enqueue failed: ${describeError(cause)}`;
        this.logger.error(
            'group flush enqueue delivery_job %d failed — aborting: %s',
            job.id,
            reason
        );
        this.observabilityRecorder.incrementCounter(
            'group_flush_enqueue_failures'
        );
        await this.router.abortDeliveryJobSafely({
            organizationId,
            job,
            reason,
            abortFailureMetricName: 'group_flush_abort_failures'
        });
    }

    private async markFlushAndReschedule(groupId: number): Promise<void> {
        const markResult = await PostgresProvider.callMethod(
            'notifications.fn_delivery_group_mark_notified',
            {p_group_id: groupId}
        );
        const mark = markResult?.rows?.[0] as
            | {has_active_members: boolean; member_count: number}
            | undefined;
        if (!mark?.has_active_members) return;
        const runAt = new Date(
            Date.now() + tuning.alert.groupIntervalSec * 1000
        );
        await this.outbox.enqueueGroupFlush(groupId, runAt, true);
    }

    private async handleGroupFlush(groupId: number): Promise<void> {
        // OWASP API7:2023 — external interactions must have a deadline so a
        // hung adapter cannot pin the worker. Standard practice: timeout the
        // whole flush, let the next tick retry.
        await withTimeout(
            () => this.doHandleGroupFlush(groupId),
            tuning.alert.groupFlushTimeoutMs,
            `group-flush:${groupId}`
        );
    }

    async __handleGroupFlushForTests(groupId: number): Promise<void> {
        await this.handleGroupFlush(groupId);
    }

    private async doHandleGroupFlush(groupId: number): Promise<void> {
        const batch = await this.loadFlushBatch(groupId);
        if (!batch) return;
        for (const row of batch.rows) {
            await this.enqueueRowJobs(row, batch.payloadFor);
        }
        await this.markFlushAndReschedule(groupId);
    }

    private async handleEscalationStage(
        payload: DeliveryEscalationStagePayload
    ): Promise<void> {
        const instance = await this.loadEscalationAlert(payload);
        if (!instance) return;
        // Stop-on-ack/resolve/clear: only an active alert keeps escalating. An ack
        // means someone owns it, so further rings stop.
        if (instance.state !== 'active') {
            this.observabilityRecorder.incrementCounter(
                'alert_escalation_skipped_by_state'
            );
            return;
        }
        // Stop-on-silence: per-alert silence cancels escalation too.
        if (this.isEscalationSilenced(instance)) {
            this.observabilityRecorder.incrementCounter(
                'alert_escalation_suppressed_by_silence'
            );
            return;
        }
        const rule = (await this.rulesFor(payload.organizationId)).find(
            (candidate) => candidate.id === payload.ruleId
        );
        if (!rule) return;
        await this.router.routeEscalationStageNotification({
            rule,
            instance,
            stage: payload.stage
        });
    }

    private isEscalationSilenced(instance: RoutableEscalationAlert): boolean {
        const until = instance.silenced_until;
        if (!until) return false;
        const ts = new Date(until).getTime();
        return Number.isFinite(ts) && ts > Date.now();
    }

    private async loadEscalationAlert(
        payload: DeliveryEscalationStagePayload
    ): Promise<RoutableEscalationAlert | null> {
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_get',
            {
                p_organization_id: payload.organizationId,
                p_id: payload.alertId
            }
        );
        const row = result?.rows?.[0] as RoutableEscalationAlert | undefined;
        return row ?? null;
    }

    // Component types a status event carries, minus readings a BLU device owns.
    private statusComponentTypes(event: NormalizedEvent): Set<string> | null {
        if (event.kind !== 'device_status_changed') return null;
        const types = new Set<string>();
        for (const key of Object.keys(event.status)) {
            if (event.promotedAway?.has(key)) continue;
            types.add(key.split(':')[0] ?? key);
        }
        return types;
    }

    // Rule-engine routing: a rule that declares its inputs only sees events carrying one.
    private readsAnyOf(
        evaluator: Evaluator,
        rule: LoadedAlertRule,
        eventTypes: ReadonlySet<string>
    ): boolean {
        if (!evaluator.inputTypes) return true;
        let inputs = this.ruleInputTypes.get(rule);
        if (inputs === undefined) {
            inputs = evaluator.inputTypes(rule);
            this.ruleInputTypes.set(rule, inputs);
        }
        if (!inputs) return true;
        for (const type of inputs) if (eventTypes.has(type)) return true;
        return false;
    }

    private async dispatch(
        event: NormalizedEvent,
        requireAcceptance = false
    ): Promise<void> {
        // Surface a rule-load blip instead of rejecting into a dropped subscriber
        // promise. No rules → nothing to evaluate, so skip the event.
        const rules = await this.rulesFor(event.organizationId).catch((err) => {
            this.observabilityRecorder.incrementCounter(
                'alert_rules_load_failed'
            );
            this.logger.warn(
                'rulesFor failed for event kind=%s org=%s: %s — event not dispatched',
                event.kind,
                event.organizationId,
                String(err)
            );
            if (requireAcceptance) throw err;
            return undefined;
        });
        if (!rules || rules.length === 0) return;
        const eventTypes = this.statusComponentTypes(event);
        const eligible = rules.flatMap((rule) => {
            const evaluator = this.evaluators.getEvaluator(rule.kind);
            if (!evaluator) return [];
            const handlesTrigger = evaluator.triggerKinds.includes(event.kind);
            const handlesClear =
                evaluator.clearKinds?.includes(event.kind) ?? false;
            if (!handlesTrigger && !handlesClear) return [];
            if (eventTypes && !this.readsAnyOf(evaluator, rule, eventTypes))
                return [];
            return [{rule, evaluator, handlesTrigger, handlesClear}];
        });
        if (eligible.length === 0) return;
        // Subject resolver hits the DB. A transient failure must NOT silence
        // every rule — fall back to an empty subject so wildcard-scope rules
        // still fire. Scoped rules (groupIds/locationIds/tagIds) will not
        // match an empty subject, which is fail-closed for them.
        const subject = await this.subjectForEvent(
            event,
            eligible.map(({rule}) => rule.scope)
        ).catch((err) => {
            this.observabilityRecorder.incrementCounter(
                'alert_subject_resolve_failed'
            );
            this.logger.warn(
                'subjectForEvent failed for event kind=%s org=%s: %s',
                event.kind,
                event.organizationId,
                String(err)
            );
            if (requireAcceptance) throw err;
            return {} as Awaited<ReturnType<typeof this.subjectForEvent>>;
        });
        const context = this.eventEvaluationContext(event);
        // One slow rule must not pin the event-loop slot.
        const RULE_DISPATCH_TIMEOUT_MS = 30_000;
        const outcomes = await runBoundedParallel({
            tasks: eligible,
            concurrency: tuning.alert.dispatchConcurrency,
            perTaskTimeoutMs: RULE_DISPATCH_TIMEOUT_MS,
            label: 'alert-dispatch',
            run: async ({rule, evaluator, handlesTrigger, handlesClear}) => {
                if (!matchesScope(rule.scope, subject)) return;

                try {
                    if (handlesTrigger)
                        await this.onTrigger({rule, evaluator}, context);
                    if (handlesClear)
                        await this.onClear({rule, evaluator}, context);
                } catch (err) {
                    this.logger.error(
                        'rule %d (%s) evaluation failed: %s',
                        rule.id,
                        rule.kind,
                        String(err)
                    );
                    if (requireAcceptance) throw err;
                }
            }
        });
        if (requireAcceptance) {
            const failures = outcomes.filter(
                (outcome) => outcome.status === 'rejected'
            );
            if (failures.length)
                throw new AggregateError(
                    failures.map((failure) => failure.reason),
                    'System health dispatch failed'
                );
        }
    }

    // Public entry point. Per-rule errors are logged and swallowed so one
    // failing rule cannot block another.
    // Alert work is capped on the shared pool (FM_DB_ALERT_MAX_CONNECTIONS).
    ingestEvent(event: NormalizedEvent): Promise<void> {
        return runAsDbWorkload('alert', () =>
            this.ingestEventAsAlertWork(event)
        );
    }

    private async ingestEventAsAlertWork(
        event: NormalizedEvent
    ): Promise<void> {
        if (!this.started) return;
        await this.dispatch(event);
        if (
            event.kind === 'device_status_changed' &&
            !event.shellyID.startsWith('vdev_')
        ) {
            for (const projected of await this.projectVirtualStatusEvents(
                event
            )) {
                await this.dispatch(projected);
            }
        }
    }

    // --- Typed producer shims -----------------------------------------------
    //
    // One-liner helpers so components do not have to open-code the event
    // envelope. Keeps the shape centralized here — evaluators and bus
    // subscribers stay in lockstep.

    reportAutomationRunFailed(
        organizationId: string,
        automationId: number,
        automationName: string,
        errorMessage: string
    ): Promise<void> {
        return this.ingestEvent({
            kind: 'automation_run_failed',
            organizationId,
            automationId,
            automationName,
            errorMessage
        });
    }

    reportSystemHealth(
        organizationId: string,
        event: SystemHealthEvent
    ): Promise<void> {
        return runAsDbWorkload('alert', async () => {
            if (!this.started) throw new Error('Alert engine is stopped');
            const sequence = event.publicationSequence;
            if (
                sequence !== undefined &&
                (!Number.isSafeInteger(sequence) || sequence <= 0)
            )
                throw Error('Invalid system health publication sequence');
            await this.fenceScope.withSystemHealthPublicationFence(
                sequence === undefined
                    ? undefined
                    : {organizationId, check: event.check, sequence},
                () =>
                    this.dispatch(
                        {kind: 'system_health', organizationId, ...event},
                        true
                    )
            );
        });
    }

    reportGrafanaAlert(
        organizationId: string,
        alert: GrafanaAlertEvent
    ): Promise<void> {
        return this.ingestEvent({
            kind: 'grafana_alert',
            organizationId,
            ...alert
        });
    }

    private subscribe(
        eventName: string,
        handler: (e: unknown, data?: event_data_t) => void
    ): void {
        const id = this.devicesEvents.addEventListener(
            internalCaller(),
            eventName,
            {},
            (event, data) => handler(event, data)
        );
        this.listenerIds.push(id);
    }

    private normalizeShelly(
        eventName: 'device_offline' | 'device_online',
        raw: unknown
    ): NormalizedEvent | null {
        const params = (raw as {params?: {shellyID?: string}})?.params;
        const shellyID = params?.shellyID;
        if (!shellyID) return null;
        const organizationId = this.devicesEvents.getDeviceOrg(shellyID);
        if (!organizationId) {
            // Race window between WaitingRoom approval and setDeviceOrg.
            // Track silently — without this counter the drop is invisible.
            this.observabilityRecorder.incrementCounter(
                'alert_event_dropped_unknown_org'
            );
            return null;
        }
        return {kind: eventName, organizationId, shellyID};
    }

    async alertEventFromStatus(
        raw: unknown,
        data?: event_data_t
    ): Promise<NormalizedEvent | null> {
        const params = (
            raw as {
                params?: {shellyID?: string; status?: Record<string, unknown>};
            }
        )?.params;
        const shellyID = params?.shellyID;
        const status = params?.status;
        if (!shellyID || !status) return null;
        const route = data?.bluetoothRoute;
        if (route) {
            const device = bluetoothAlertDevice(
                route,
                {
                    presence: 'online',
                    status
                },
                this.virtualDevicesReads
            );
            return {
                kind: 'device_status_changed',
                organizationId: route.organizationId,
                shellyID,
                device,
                deviceName: device.info?.name as string | undefined,
                status
            };
        }
        const organizationId = this.devicesEvents.getDeviceOrg(shellyID);
        if (!organizationId) {
            this.observabilityRecorder.incrementCounter(
                'alert_event_dropped_unknown_org'
            );
            return null;
        }
        const device = this.devicesRegistry.getDevice(shellyID) ?? undefined;
        const bluetoothIdentity = status.bluetoothdevice;
        const bluetoothRecord =
            bluetoothIdentity &&
            typeof bluetoothIdentity === 'object' &&
            !Array.isArray(bluetoothIdentity)
                ? (bluetoothIdentity as Record<string, unknown>)
                : undefined;
        const bluetoothName =
            typeof bluetoothRecord?.name === 'string'
                ? bluetoothRecord.name
                : undefined;
        const deviceName =
            typeof device?.info?.name === 'string'
                ? device.info.name
                : bluetoothName;
        const promotedAway = device
            ? await this.promotedGatewayComponents(organizationId, shellyID)
            : undefined;
        return {
            kind: 'device_status_changed',
            organizationId,
            shellyID,
            device,
            deviceName,
            status,
            ...(promotedAway?.size ? {promotedAway} : {})
        };
    }

    // The gateway's readings an added BLU device owns; cached per route snapshot.
    private async promotedGatewayComponents(
        organizationId: string,
        gatewayExternalId: string
    ): Promise<ReadonlySet<string>> {
        const routes = await this.shellyEvents.promotedStatusRoutesForGateway(
            organizationId,
            gatewayExternalId
        );
        let keys = this.promotedKeysByRoutes.get(routes);
        if (!keys) {
            keys = new Set(routes.keys());
            this.promotedKeysByRoutes.set(routes, keys);
        }
        return keys;
    }

    // Drops events for unresolved orgs — same fail-closed pattern as status.
    private normalizeDeviceEvent(
        envelope: DeviceEventEnvelope
    ): NormalizedEvent | null {
        const organizationId = this.devicesEvents.getDeviceOrg(
            envelope.shellyID
        );
        if (!organizationId) {
            // Untrusted device (no org) — drop like status events.
            this.observabilityRecorder.incrementCounter(
                'alert_event_dropped_unknown_org'
            );
            return null;
        }
        const device =
            this.devicesRegistry.getDevice(envelope.shellyID) ?? undefined;
        return {
            kind: 'device_event_received',
            organizationId,
            shellyID: envelope.shellyID,
            device,
            componentType: envelope.componentType,
            componentKey: envelope.componentKey,
            event: envelope.event,
            ts: envelope.ts,
            attrs: envelope.attrs
        };
    }

    start(): void {
        if (this.started) return;
        this.started = true;
        if (!this.alertStateSignalsSubscribed) {
            this.alertStateSignalsSubscribed = true;
            fireAndForget('onAnyOrg.alert-state-changed', () =>
                onAnyOrg(this.applyAlertStateSignal.bind(this))
            );
        }

        this.outbox.registerMotionClearHandler((params) =>
            this.handleMotionClear(params)
        );
        this.outbox.registerOfflineFireHandler((payload) =>
            this.handleOfflineFire(payload)
        );
        this.outbox.registerStateHoldHandler((p) => this.handleStateHold(p));
        this.outbox.registerGroupFlushHandler((g) => this.handleGroupFlush(g));
        this.outbox.registerEscalationStageHandler(
            this.handleEscalationStage.bind(this)
        );
        this.outbox.registerDigestFlushHandler(() => this.handleDigestFlush());

        this.subscribe('Shelly.Disconnect', (raw) => {
            const e = this.normalizeShelly('device_offline', raw);
            if (e) void this.ingestEvent(e).catch(this.logIngestError);
        });
        this.subscribe('Shelly.Connect', (raw) => {
            const e = this.normalizeShelly('device_online', raw);
            if (e) void this.ingestEvent(e).catch(this.logIngestError);
        });
        this.subscribe('Shelly.Status', (raw, data) => {
            void this.alertEventFromStatus(raw, data)
                .then((e) => (e ? this.ingestEvent(e) : undefined))
                .catch(this.logIngestError);
        });
        this.deviceEventUnsubscribe = this.shellyEvents.onDeviceEvent(
            (envelope) => {
                const e = this.normalizeDeviceEvent(envelope);
                if (e) void this.ingestEvent(e).catch(this.logIngestError);
            }
        );

        this.logger.info(
            'AlertEngine started — %d rule kind(s) wired: %s',
            this.evaluators.registeredKinds().length,
            this.evaluators.registeredKinds().join(', ')
        );
    }

    stop(): void {
        this.readBatches.invalidateOpenInstanceReadBatches();
        if (!this.started) return;
        for (const id of this.listenerIds) {
            this.devicesEvents.removeEventListener(id, '');
        }
        this.listenerIds.length = 0;
        this.deviceEventUnsubscribe?.();
        this.deviceEventUnsubscribe = undefined;
        this.rulesByOrg.clear();
        this.alertInstanceTransitionState.clear();
        this.openAlertSet.clearOpenAlertSet();
        this.orgEvalQueued.clear();
        this.orgEvalRerunPending.clear();
        this.started = false;
        this.logger.info('AlertEngine stopped');
    }
}
