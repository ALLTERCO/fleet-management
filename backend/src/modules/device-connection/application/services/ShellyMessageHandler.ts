import {randomUUID} from 'node:crypto';

import {
    SINGLE_FREQ_FIELD,
    SINGLE_VOLTAGE_FIELD
} from '@contracts/componentPower';
import {DEVICE_HEALTH_SENSOR_SOURCE} from '@contracts/sensor';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod, rawCall} from '@platform/database/PostgresProvider';
import {runAsDbWorkload} from '@platform/database/services/databaseDbWorkPriority.service';
import {incrementCounter} from '@platform/observability/Observability';
import {noteLiveWrite} from '@platform/observability/services/liveWriteLatency';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    findComponentEvent,
    type ResolvedEvent
} from '@platform/rpc/component/componentEvents';
import {createCircuitBreaker} from '@platform/shared/services/circuitBreaker';
import {fireAndForget} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {createQueueFlusher} from '@platform/shared/services/queueFlusher';
import {SingleFlight} from '@platform/shared/services/singleFlight';
import {boundedLogDedupeSet} from '@platform/shared/utils/boundedLogDedupeSet';
import {
    toEpochSeconds,
    toEpochSecondsMs
} from '@platform/shared/utils/epochSeconds';
import {isPlainObject} from '@platform/shared/utils/isPlainObject';
import {flattie} from 'flattie';

import {CONN_METRIC} from '../types/deviceConnectionMetrics.types';
import {
    cfgRevJumped,
    classifyNativeBinary,
    currentCfgRev,
    dropMalformedZoneReadings,
    emptyStatusPushQueue,
    extractComponentKey,
    extractFieldName,
    findGetConfigMethod,
    legacyResolve,
    mergeStatusSources,
    previousValueOf,
    previousValues,
    resolveDiscoveryRssi,
    resolveEvent,
    safeStringifyRawEvent,
    sleepTimestampMs,
    toDeviceEventDescriptor,
    toNativeBinaryState,
    unknownEventKey
} from '../utils/deviceConnectionShellyMessageHandler.util';
import {DeviceConnectionFence, fenceParams} from './deviceConnectionFence';
import {connectionDevices} from './ports/devices.slot';
import {
    appendEmStats,
    recordEmLiveDebugValue,
    spillEmStatsBatch,
    splitEmStatsBatch
} from './ports/emStatsWrite.slot';
import {
    captureEnergyRow,
    domainContradictsSignals,
    invalidateEnergyClassifierDevice
} from './ports/energyCapture.slot';
import {
    acceptEmRecordPush,
    emCounterReadingLiveQueue,
    emStatsLiveQueue,
    evaluateEmSync,
    seedEmSyncFromDevices
} from './ports/energyLiveQueues.slot';

import type {
    StatusBatchReceipt,
    StatusSourceDevice
} from '@modules/devices/public/types/devices.batchCoalescer.types';
import type {CaptureSensorRows} from '@modules/devices/public/types/devices.ingress.types';
import type {RuntimeMessageDevice as HandledDevice} from '@modules/devices/public/types/devices.runtimeMessages.types';
import type {NotifyEventEnvelope} from '@modules/devices/public/types/devices.shellyEvents.types';
import type {BTHomeActionEvent} from '@modules/devices/public/types/devices.types';
import type {CounterName} from '@platform/observability/services/counters';
import type {
    PathChange,
    ShellyMessageData,
    ShellyMessageIncoming
} from '@platform/rpc/types';
import type {
    ComponentConfigResolver,
    ComponentSignalResolver,
    EnergyRowInput,
    ResolvedRowObserver
} from '../../public/types/deviceConnection.energyCapture.types';
import type {EmCounterReadingBatch} from '../../public/types/deviceConnection.energyLiveQueues.types';
import type {
    PendingMessage,
    StatusDiff,
    StatusValueInput
} from '../types/deviceConnectionShellyMessageHandler.types';
import type {
    shelly_event_t,
    t_intermid_1
} from '../types/deviceConnectionShellyMessageHandlerServices.types';

// Cap the array so a hostile or malformed device can't amplify a payload to every org UI
const PRESENCE_TRACK_MAX_OBJECTS = 128;

// A failed or timed-out append may still commit, so pending rows keep their receipt id until written.
interface PendingStatusBatch {
    batch: t_intermid_1;
    organizationIds: string[];
    sourceDevices: StatusSourceDevice[];
    receipt: StatusBatchReceipt;
}

// Untyped like the raw NotifyEvent frame so field access stays cast-free
interface DeviceEventContext {
    shelly: HandledDevice;
    component: string;
    evt: shelly_event_t;
    event: any;
    resolved: ResolvedEvent | undefined;
}

type DeviceEventHandler = (ctx: DeviceEventContext) => void;

type SensorRows = Parameters<CaptureSensorRows>[0];
type NumericRow = SensorRows['numeric'][number];
type EventRow = SensorRows['events'][number];
type SensorSource = NumericRow['source'];

// Mirrors EntityComposer's parsers; addon check copied because it isn't exported
function resolveNativeSensorSource(
    shellyId: string,
    componentId: number,
    embedded: boolean,
    devicesHelpers: DevicesReadsFacade
): SensorSource {
    if (embedded) return DEVICE_HEALTH_SENSOR_SOURCE;
    const device = connectionDevices.getDevice(shellyId);
    if (
        device &&
        devicesHelpers.isWallDisplayInfo(device.info) &&
        device.config.sys?.ext_sensor_id
    ) {
        return 'blu';
    }
    const isAddon =
        componentId >= 100 && !!device?.config.sys?.device?.addon_type;
    return isAddon ? 'addon' : 'builtin';
}

const parityCounters = {
    both_null: 'energy_classifier_parity_both_null',
    v2_only: 'energy_classifier_parity_v2_only',
    legacy_only: 'energy_classifier_parity_legacy_only',
    match: 'energy_classifier_parity_match',
    mismatch: 'energy_classifier_parity_mismatch'
} as const satisfies Record<string, CounterName>;

interface ComponentRef {
    key: string;
    type: string;
    id: number | undefined;
}

/** What ShellyMessageHandler offers its takers. */
interface ShellyMessageHandlerContract
    extends Pick<
        ShellyMessageHandler,
        | 'enqueueStatusValues'
        | 'flushPendingOnShutdown'
        | 'flushBeforeDeviceIdentityChange'
        | 'seedEmSyncFromDeviceCollector'
        | 'handleMessage'
        | 'statusSelectivePush'
        | 'processPendingMessages'
        | 'routeEnergyRow'
    > {}

@Injectable()
export class ShellyMessageHandler implements ShellyMessageHandlerContract {
    // One cadence so each lifetime upsert lands with its em_stats rows; overflow drops by age
    private static readonly FLUSH_INTERVAL_MS =
        tuning.energy.emStatsFlushIntervalMs;

    private static readonly FLUSH_RETRY_MAX = tuning.energy.emStatsRetryMaxRows;

    private static readonly FLUSH_RETRY_BACKOFF_MAX_MS =
        tuning.energy.emStatsRetryBackoffMaxMs;

    private static readonly FLUSH_MAX_AGE_MS =
        tuning.energy.emStatsMaxAgeS * 1000;

    // One set both narrows the type (isButtonEvent) and fills the dispatch map
    private static readonly BUTTON_EVENTS: ReadonlySet<BTHomeActionEvent> =
        new Set([
            'single_push',
            'double_push',
            'triple_push',
            'long_push',
            'long_double_push',
            'long_triple_push',
            'rotate_left',
            'rotate_right',
            'hold_press'
        ]);

    private readonly logger = getLogger('message-parser');

    // Bounded dedup on (componentType, event) so hostile firmware can't grow it forever
    private readonly loggedUnknownEvents = boundedLogDedupeSet();

    private statusDrops = 0;

    private status_push_queue: t_intermid_1 = emptyStatusPushQueue();

    private statusQueueOrgIds = new Set<string>();

    private statusQueueSources = new Map<number, StatusSourceDevice>();

    private statusFlushInProgress = false;

    private lastFlushMs = 0;

    private lastFlushBatchSize = 0;

    private statusFlushTimer: ReturnType<typeof setInterval> | undefined;

    private inFlightStatusFlush: Promise<void> | null = null;

    private readonly pendingMessages: PendingMessage[] = [];

    // While Redis fails the breaker writes straight to PostgreSQL, capped per flush
    private readonly statusRedisBreaker = createCircuitBreaker(
        tuning.status.redisFallbackCooldownMs
    );

    private pendingStatusBatch: PendingStatusBatch | null = null;

    private readonly emStatsFlusher = createQueueFlusher({
        name: 'em_stats',
        counters: {
            flushes: 'em_stats_flushes',
            flushesSkipped: 'em_stats_flushes_skipped',
            flushErrors: 'em_stats_flush_errors',
            dataDropped: 'em_stats_data_dropped'
        },
        queue: emStatsLiveQueue,
        // 15-second live status pipeline; energy saves are capped on the shared pool
        flush: (batch) =>
            runAsDbWorkload('energy', () =>
                appendEmStats(
                    {...batch, p_source: 'live'},
                    {callDb: callMethod}
                )
            ),
        split: (batch) =>
            splitEmStatsBatch(batch, tuning.energy.emStatsWriteMaxRows),
        batchSize: (batch) => batch.p_ts.length,
        intervalMs: ShellyMessageHandler.FLUSH_INTERVAL_MS,
        retryMax: ShellyMessageHandler.FLUSH_RETRY_MAX,
        retryBackoffMaxMs: ShellyMessageHandler.FLUSH_RETRY_BACKOFF_MAX_MS,
        maxAgeMs: ShellyMessageHandler.FLUSH_MAX_AGE_MS,
        spill: (batch) => spillEmStatsBatch({...batch, p_source: 'live'})
    });

    private readonly lifetimeFlusher = createQueueFlusher({
        name: 'lifetime',
        counters: {
            flushes: 'lifetime_flushes',
            flushesSkipped: 'lifetime_flushes_skipped',
            flushErrors: 'lifetime_flush_errors',
            dataDropped: 'lifetime_data_dropped'
        },
        queue: {
            size: () => connectionDevices.lifetimeSize(),
            drain: () => connectionDevices.drainLifetime(),
            prepend: (batch) => connectionDevices.prependLifetime(batch)
        },
        flush: (batch) => connectionDevices.flushLifetimeBatch(batch),
        batchSize: (batch) => batch.p_ts.length,
        intervalMs: ShellyMessageHandler.FLUSH_INTERVAL_MS,
        retryMax: ShellyMessageHandler.FLUSH_RETRY_MAX,
        retryBackoffMaxMs: ShellyMessageHandler.FLUSH_RETRY_BACKOFF_MAX_MS,
        maxAgeMs: ShellyMessageHandler.FLUSH_MAX_AGE_MS
    });

    private readonly emCounterReadingFlusher = createQueueFlusher({
        name: 'em_counter_reading',
        counters: {
            flushes: 'em_counter_reading_flushes',
            flushesSkipped: 'em_counter_reading_flushes_skipped',
            flushErrors: 'em_counter_reading_flush_errors',
            dataDropped: 'em_counter_reading_data_dropped'
        },
        queue: emCounterReadingLiveQueue,
        flush: async (batch) => {
            await runAsDbWorkload('energy', () =>
                this.writeCounterReadings(batch)
            );
        },
        batchSize: (batch) => batch.p_device.length,
        intervalMs: ShellyMessageHandler.FLUSH_INTERVAL_MS,
        // The queue enforces its own bound, so the flusher always keeps a failed batch.
        retryMax: Number.MAX_SAFE_INTEGER,
        retryBackoffMaxMs: ShellyMessageHandler.FLUSH_RETRY_BACKOFF_MAX_MS
    });

    // Catalog cache must drop when firmware republishes its event vocabulary.
    private readonly priorCfgRev = new WeakMap<HandledDevice, number>();

    // Kinds absent here fall to handleUnknownEvent; button events come from BUTTON_EVENTS
    private readonly deviceEventHandlers: Partial<
        Record<shelly_event_t, DeviceEventHandler>
    > = {
        config_changed: this.handleConfigChangedEvent.bind(this),
        component_added: this.handleComponentLifecycle.bind(this),
        component_removed: this.handleComponentLifecycle.bind(this),
        track: this.handlePresenceTrack.bind(this),
        no_track: this.handlePresenceTrack.bind(this),
        device_discovered: this.handleBthomeDiscovery.bind(this),
        discovery_done: this.handleBthomeDiscovery.bind(this),
        scan_complete: this.handleDaliEvent.bind(this),
        ping_complete: this.handleDaliEvent.bind(this),
        ota_begin: this.handleOta.bind(this),
        ota_progress: this.handleOta.bind(this),
        ota_error: this.handleOta.bind(this),
        ota_success: this.handleOta.bind(this),
        sleep: this.handleSleepEvent.bind(this),
        media_ready: this.handleCameraMedia.bind(this),
        upload_complete: this.handleCameraMedia.bind(this),
        upload_failed: this.handleCameraMedia.bind(this),
        data: this.handleEmRecordPush.bind(this)
    };

    private readonly observabilityParitySink = {
        record(outcome: keyof typeof parityCounters): void {
            incrementCounter(parityCounters[outcome]);
        }
    };

    // DeviceCollector keeps the latest config in memory; null if device or component unknown
    private readonly componentConfigResolver: ComponentConfigResolver = (
        shellyId,
        componentKey
    ) => {
        const device = connectionDevices.getDevice(shellyId);
        if (!device) return null;
        return (
            (device.config as Record<string, unknown> | undefined)?.[
                componentKey
            ] ?? null
        );
    };

    // Uses merged status so AC/DC detection sees current values when a NotifyStatus omits them
    private readonly componentSignalResolver: ComponentSignalResolver = (
        shellyId,
        componentKey
    ) => {
        const device = connectionDevices.getDevice(shellyId);
        if (!device) return null;
        const status = (device.status as Record<string, unknown> | undefined)?.[
            componentKey
        ];
        if (!status || typeof status !== 'object') return null;
        const s = status as Record<string, unknown>;
        const freq = s[SINGLE_FREQ_FIELD];
        const voltage = s[SINGLE_VOLTAGE_FIELD];
        return {
            freq: typeof freq === 'number' ? freq : undefined,
            voltage: typeof voltage === 'number' ? voltage : undefined
        };
    };

    // Count DC classifications and trace each device once, without flooding the hot path
    private readonly energyDomainTraced = boundedLogDedupeSet();

    private readonly onEnergyRowResolved: ResolvedRowObserver = (row) => {
        if (!row.domain.startsWith('dc_')) return;
        this.recorder.incrementCounter(CONN_METRIC.energyDomainDc);
        // A dc_* row on a component reporting real AC frequency is likely misclassified; warn once
        const signals = this.componentSignalResolver(
            row.shellyId,
            row.componentKey
        );
        if (signals && domainContradictsSignals(row.domain, signals)) {
            this.recorder.incrementCounter(
                CONN_METRIC.energyDomainContradiction
            );
            this.traceOnce(
                `contradiction|${row.shellyId}|${row.componentKey}`,
                () =>
                    this.logger.warn(
                        'energy domain contradiction: %s %s tagged %s but reports freq=%d Hz — DC has no frequency',
                        row.shellyId,
                        row.componentKey,
                        row.domain,
                        signals.freq
                    )
            );
        }
        this.traceOnce(
            `${row.shellyId}|${row.componentKey}|${row.domain}`,
            () =>
                this.logger.debug(
                    'energy domain %s: %s %s tag=%s',
                    row.domain,
                    row.shellyId,
                    row.componentKey,
                    row.tag
                )
        );
    };

    // Collapses a burst of config_changed events into one GetConfig so the queue can't fill
    private readonly configRefreshFlight = new SingleFlight<string, void>(
        'shelly-config-refresh'
    );

    constructor(
        private readonly fence: DeviceConnectionFence,
        private readonly devicesHelpers: DevicesReadsFacade,
        private readonly recorder: ObservabilityRecorder
    ) {
        process.nextTick(this.startStatusFlushInterval.bind(this));
        for (const action of ShellyMessageHandler.BUTTON_EVENTS) {
            this.deviceEventHandlers[action] =
                this.handleButtonEvent.bind(this);
        }
        // Register observability module stats
        this.recorder.registerModule('statusQueue', {
            stats: () => ({
                pending: this.pendingMessages.length,
                pendingMax: tuning.status.queueMax,
                drops: this.statusDrops,
                queueSize:
                    this.status_push_queue.p_ts.length +
                    (this.pendingStatusBatch?.batch.p_ts.length ?? 0),
                flushing: this.statusFlushInProgress,
                emStatsQueueSize: emStatsLiveQueue.size(),
                lastFlushMs: this.lastFlushMs,
                lastFlushBatchSize: this.lastFlushBatchSize,
                // Prev values come from the in-event diff; stats stay 0 for dashboards reading these keys
                statusCacheDevices: 0,
                statusCacheEntries: 0
            }),
            topology: {
                role: 'transform',
                cluster: 'pipeline',
                upstreams: ['registry'],
                downstreams: ['dbPool', 'emSync'],
                label: 'Status Queue',
                description: 'Device status message pipeline',
                route: '/monitoring/services'
            }
        });
    }

    // One-shot WARN with full diagnostic so we can root-cause without guessing.
    private logUnknownEventDiagnostic(
        shelly: HandledDevice,
        component: unknown,
        eventName: string,
        rawEvent: Record<string, unknown>
    ): void {
        const catalog = shelly.eventCatalog;
        const entriesForName =
            catalog?.byEventName
                .get(eventName)
                ?.map((d) => `${d.component}.${d.event}`) ?? [];
        const knownComponents = catalog
            ? [...new Set(catalog.all.map((d) => d.component))].sort()
            : [];
        this.logger.warn(
            'Unknown device event "%s" — auto-forwarded. shellyID=%s component=%s fw=%s catalog=%s catalogSize=%d catalogComplete=%s entriesForName=%s knownComponents=%s rawEvent=%s',
            eventName,
            shelly.shellyID,
            String(component),
            shelly.info?.fw_id ?? 'unknown',
            catalog ? 'present' : 'absent',
            catalog?.all.length ?? 0,
            catalog ? (catalog.complete ? 'true' : 'false') : 'n/a',
            entriesForName.length ? entriesForName.join(',') : 'none',
            knownComponents.length ? knownComponents.join(',') : 'none',
            safeStringifyRawEvent(rawEvent)
        );
    }

    private broadcastUmbrellaDeviceEvent(
        shelly: HandledDevice,
        rawEvent: Record<string, unknown>,
        resolved: ResolvedEvent | undefined
    ): void {
        const component =
            typeof rawEvent.component === 'string' ? rawEvent.component : '';
        const eventName =
            typeof rawEvent.event === 'string' ? rawEvent.event : '';
        if (!component || !eventName) return;
        // Persist and live-stream device events (button push, etc.) into the change journal
        connectionDevices.captureDeviceEvent({
            device: shelly,
            component,
            event: eventName,
            data: rawEvent.data,
            tsEpochSec:
                typeof rawEvent.ts === 'number' ? rawEvent.ts : undefined
        });
        connectionDevices.broadcastDeviceEventForBackend({
            device: shelly,
            raw: rawEvent as NotifyEventEnvelope,
            descriptor: toDeviceEventDescriptor(resolved),
            descriptorSource: resolved?.source ?? null
        });
    }

    // Spill to the DLQ with error logging so Redis outages aren't silent unhandled rejections
    private spillBatchSafely(
        batch: t_intermid_1,
        organizationIds: readonly string[] = [],
        sourceDevices: readonly StatusSourceDevice[] = []
    ): void {
        void connectionDevices.appendStatusBatchBestEffort({
            batch,
            organizationIds,
            sourceDevices
        });
    }

    enqueueStatusValues(values: readonly StatusValueInput[]): void {
        const batch = emptyStatusPushQueue();
        const organizationIds = new Set<string>();
        const sourceDevices = new Map<number, StatusSourceDevice>();
        for (const input of values) {
            const group = this.devicesHelpers.statusFieldGroup(input.field);
            if (!group || !Number.isFinite(input.value)) continue;
            batch.p_ts.push(toEpochSecondsMs(input.ts, Date.now() / 1000));
            batch.p_id.push(input.deviceId);
            batch.p_field.push(input.field);
            batch.p_field_group.push(group);
            batch.p_value.push(input.value);
            batch.p_prev_value.push(
                typeof input.previousValue === 'number' &&
                    Number.isFinite(input.previousValue)
                    ? input.previousValue
                    : input.value
            );
            const organizationId = input.organizationId;
            if (organizationId) {
                organizationIds.add(organizationId);
                sourceDevices.set(input.deviceId, {
                    deviceListId: input.deviceId,
                    externalId: input.shellyId,
                    organizationId
                });
            }
        }
        if (batch.p_ts.length === 0) return;
        if (
            this.status_push_queue.p_ts.length + batch.p_ts.length >
            tuning.status.queueMax
        ) {
            this.recorder.incrementCounter(CONN_METRIC.statusQueueSpilled);
            this.spillBatchSafely(
                batch,
                [...organizationIds],
                [...sourceDevices.values()]
            );
            return;
        }
        if (
            [...sourceDevices.values()].some(
                (source) =>
                    this.statusQueueSources.has(source.deviceListId) &&
                    this.statusQueueSources.get(source.deviceListId)
                        ?.organizationId !== source.organizationId
            )
        ) {
            const older = this.takeStatusQueue();
            this.spillBatchSafely(
                older.batch,
                older.organizationIds,
                older.sourceDevices
            );
        }
        for (let i = 0; i < batch.p_ts.length; i++) {
            this.status_push_queue.p_ts.push(batch.p_ts[i]);
            this.status_push_queue.p_id.push(batch.p_id[i]);
            this.status_push_queue.p_field.push(batch.p_field[i]);
            this.status_push_queue.p_field_group.push(batch.p_field_group[i]);
            this.status_push_queue.p_value.push(batch.p_value[i]);
            this.status_push_queue.p_prev_value.push(batch.p_prev_value[i]);
        }
        for (const organizationId of organizationIds) {
            this.statusQueueOrgIds.add(organizationId);
        }
        mergeStatusSources(this.statusQueueSources, sourceDevices.values());
    }

    private takeStatusQueue(): {
        batch: t_intermid_1;
        organizationIds: string[];
        sourceDevices: StatusSourceDevice[];
    } {
        const batch = this.status_push_queue;
        const organizationIds = [...this.statusQueueOrgIds];
        const sourceDevices = [...this.statusQueueSources.values()];
        this.status_push_queue = emptyStatusPushQueue();
        this.statusQueueOrgIds = new Set();
        this.statusQueueSources = new Map();
        return {batch, organizationIds, sourceDevices};
    }

    private async appendStatusQueueToRedis(input: {
        batch: t_intermid_1;
        organizationIds: readonly string[];
        sourceDevices: readonly StatusSourceDevice[];
        receipt?: StatusBatchReceipt;
    }): Promise<void> {
        const appendStart = performance.now();
        await connectionDevices.appendStatusBatch(input);
        this.recorder.recordDbTiming(
            'status_stream_append',
            performance.now() - appendStart
        );
    }

    // Build a status batch from one message, for spilling to the DLQ
    private pendingMessageToStatusBatch(msg: PendingMessage): t_intermid_1 {
        const out = emptyStatusPushQueue();
        const previous = previousValues(msg.changes);
        const {ts: rawTs, ...components} = msg.params;
        const tsSec = toEpochSecondsMs(rawTs, msg.receivedAtSec);
        const flat = flattie(components);
        for (const k of Object.keys(flat)) {
            const group = this.devicesHelpers.statusFieldGroup(k);
            if (group === undefined) continue;
            const v = flat[k];
            if (typeof v !== 'number' || !Number.isFinite(v)) continue;
            const prev = previousValueOf(previous, k, v);
            out.p_ts.push(tsSec);
            out.p_id.push(msg.deviceId);
            out.p_field.push(k);
            out.p_field_group.push(group);
            out.p_value.push(v);
            out.p_prev_value.push(typeof prev === 'number' ? prev : v);
        }
        return out;
    }

    // Spill to the DLQ instead of dropping on queue-full, so at-least-once holds
    private spillOverflowMessage(msg: PendingMessage): void {
        const batch = this.pendingMessageToStatusBatch(msg);
        if (batch.p_ts.length === 0) return;
        this.recorder.incrementCounter(CONN_METRIC.statusQueueSpilled);
        const orgId = msg.organizationId;
        this.spillBatchSafely(
            batch,
            orgId ? [orgId] : [],
            orgId
                ? [
                      {
                          deviceListId: msg.deviceId,
                          externalId: msg.shellyId,
                          organizationId: orgId,
                          fence: this.fence.deviceFence(msg.shellyId)
                      }
                  ]
                : []
        );
    }

    // Shared by the timer and shutdown drain so the last batch isn't dropped on reboot
    private async flushStatusQueueOnce(): Promise<void> {
        if (this.pendingMessages.length > 0) {
            const batch = this.pendingMessages.splice(0);
            const processStart = performance.now();
            await this.processPendingMessages(batch);
            this.recorder.recordDbTiming(
                'status_process',
                performance.now() - processStart
            );
        }

        if (tuning.status.redisFirst) {
            await this.flushStatusRedisFirst();
            return;
        }
        const sl = this.status_push_queue.p_ts.length;
        if (!sl) return;
        this.lastFlushBatchSize = sl;
        const {
            batch: toFlush,
            organizationIds,
            sourceDevices
        } = this.takeStatusQueue();
        this.statusFlushInProgress = true;
        if (this.recorder.isDbWritesDisabled()) {
            this.recorder.incrementCounter(CONN_METRIC.statusFlushesSkipped);
            // Spill instead of clearing — DLQ stream drains when PG resumes.
            this.spillBatchSafely(toFlush, organizationIds, sourceDevices);
            this.statusFlushInProgress = false;
            return;
        }
        if (tuning.status.redisShadow) {
            this.appendStatusQueueToRedis({
                batch: toFlush,
                organizationIds,
                sourceDevices
            }).catch((e) => {
                this.recorder.incrementCounter(
                    CONN_METRIC.statusStreamAppendErrors
                );
                this.logger.warn('status shadow append failed', {err: e});
            });
        }
        this.recorder.incrementCounter(CONN_METRIC.statusFlushes);
        const flushStart = performance.now();
        try {
            this.logger.info('---->>> Syncing status, length %d', sl);
            await rawCall(
                'device.fn_status_push',
                this.devicesHelpers.storedStatusRows(toFlush)
            );
            await this.projectFlushedStatus(toFlush, sourceDevices);
            const flushElapsed = performance.now() - flushStart;
            this.lastFlushMs = flushElapsed;
            this.recorder.recordDbTiming('status_flush', flushElapsed);
            noteLiveWrite('status', flushElapsed);
        } catch (e) {
            this.logger.error('Failed to flush status queue', {err: e});
            this.recorder.incrementCounter(CONN_METRIC.statusFlushErrors);
            // Spill to DLQ so the drainer can replay when PG recovers.
            this.spillBatchSafely(toFlush, organizationIds, sourceDevices);
        } finally {
            this.statusFlushInProgress = false;
        }
    }

    private async projectFlushedStatus(
        batch: t_intermid_1,
        sourceDevices: readonly StatusSourceDevice[]
    ): Promise<void> {
        try {
            // This flush wrote PostgreSQL, so Redis is off or failing here.
            await connectionDevices.projectPersistedStatusBatch(batch, {
                sourceDevices,
                legacySourceMetadata: false,
                redisFirst: false
            });
        } catch (error) {
            this.recorder.incrementCounter(
                CONN_METRIC.virtualProjectionDrainErrors
            );
            this.logger.warn(
                'status projection failed (non-fatal): %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    private async flushStatusRedisFirst(): Promise<void> {
        if (!this.pendingStatusBatch) {
            const sl = this.status_push_queue.p_ts.length;
            if (!sl) return;
            this.lastFlushBatchSize = sl;
        }
        const current: PendingStatusBatch = this.pendingStatusBatch ?? {
            ...this.takeStatusQueue(),
            receipt: {
                batchId: randomUUID(),
                firstChunk: 0,
                chunkRows: tuning.status.directMaxRows
            }
        };
        this.pendingStatusBatch = null;
        this.statusFlushInProgress = true;
        try {
            if (this.statusRedisBreaker.allows()) {
                try {
                    await this.appendStatusQueueToRedis(current);
                    if (this.statusRedisBreaker.isOpen()) {
                        this.logger.info('status Redis-first append recovered');
                    }
                    this.statusRedisBreaker.success();
                    this.recorder.setGauge(CONN_METRIC.redisBreakerOpen, 0);
                    return;
                } catch (e) {
                    this.recorder.incrementCounter(
                        CONN_METRIC.statusStreamAppendErrors
                    );
                    this.recorder.incrementCounter(
                        CONN_METRIC.statusStreamDegraded
                    );
                    this.logger.error(
                        'status Redis-first append failed, writing PostgreSQL directly',
                        {err: e}
                    );
                    this.statusRedisBreaker.failure();
                    this.recorder.setGauge(CONN_METRIC.redisBreakerOpen, 1);
                }
            }
            this.pendingStatusBatch = current;
            await this.writeStatusChunkDirect(current);
        } finally {
            this.statusFlushInProgress = false;
        }
    }

    // One chunk of FM_STATUS_DIRECT_MAX_ROWS per tick bounds the PostgreSQL write rate.
    private async writeStatusChunkDirect(
        current: PendingStatusBatch
    ): Promise<void> {
        if (this.recorder.isDbWritesDisabled()) {
            this.recorder.incrementCounter(CONN_METRIC.statusFlushesSkipped);
            return;
        }
        const {chunkRows} = current.receipt;
        const chunk = this.devicesHelpers.sliceStatusBatch(
            current.batch,
            0,
            chunkRows
        );
        const chunkId = `${current.receipt.batchId}.${current.receipt.firstChunk}`;
        this.recorder.incrementCounter(CONN_METRIC.statusDirectFallbackFlushes);
        this.recorder.incrementCounter(
            CONN_METRIC.statusDirectFallbackRows,
            chunk.p_ts.length
        );
        this.recorder.incrementCounter(CONN_METRIC.statusFlushes);
        const flushStart = performance.now();
        let owned: t_intermid_1;
        try {
            this.logger.info(
                '---->>> Syncing status, length %d',
                chunk.p_ts.length
            );
            owned = await this.devicesHelpers.pushStatusBatches(
                'direct',
                chunk,
                chunk.p_ts.map(() => chunkId),
                current.sourceDevices
            );
        } catch (e) {
            // PostgreSQL failed too: keep the rows pending for the next tick.
            this.logger.error('Failed to flush status queue', {err: e});
            this.recorder.incrementCounter(CONN_METRIC.statusFlushErrors);
            return;
        }
        this.keepRestOfStatusBatch(current, chunkRows);
        await this.projectFlushedStatus(owned, current.sourceDevices);
        const flushElapsed = performance.now() - flushStart;
        this.lastFlushMs = flushElapsed;
        this.recorder.recordDbTiming('status_flush', flushElapsed);
    }

    private keepRestOfStatusBatch(
        current: PendingStatusBatch,
        chunkRows: number
    ): void {
        const rest = this.devicesHelpers.sliceStatusBatch(
            current.batch,
            chunkRows
        );
        this.pendingStatusBatch =
            rest.p_ts.length > 0
                ? {
                      ...current,
                      batch: rest,
                      receipt: {
                          ...current.receipt,
                          firstChunk: current.receipt.firstChunk + 1
                      }
                  }
                : null;
    }

    // In-flight promise serialises ticks and lets shutdown await the flush; start deferred
    private startStatusFlushInterval() {
        this.statusFlushTimer = setInterval(() => {
            void this.runStatusFlush();
        }, tuning.status.flushIntervalMs);
        this.statusFlushTimer.unref?.();
    }

    private async runStatusFlush(): Promise<void> {
        if (this.inFlightStatusFlush) return this.inFlightStatusFlush;
        this.inFlightStatusFlush = this.flushStatusQueueOnce().finally(() => {
            this.inFlightStatusFlush = null;
        });
        return this.inFlightStatusFlush;
    }

    // Counter readings are device facts: the fence keeps late ones within the grace.
    private async writeCounterReadings(
        batch: EmCounterReadingBatch
    ): Promise<void> {
        const {fences, ...rows} = batch;
        await this.fence.writeLeaseGroups(
            callMethod,
            'device_em.fn_em_counter_reading_push_organization_fenced',
            'em_counter_reading',
            {
                ...rows,
                p_organization_id:
                    rows.p_organization_id ?? rows.p_device.map(() => null)
            },
            fences ?? [],
            fenceParams()
        );
    }

    // Stop timers and write every in-memory buffer to PG so a reboot doesn't drop them
    async flushPendingOnShutdown(): Promise<void> {
        if (this.statusFlushTimer) clearInterval(this.statusFlushTimer);
        await this.runStatusFlush();
        await this.emStatsFlusher.stop();
        await this.lifetimeFlusher.stop();
        await this.emCounterReadingFlusher.stop();
    }

    async flushBeforeDeviceIdentityChange(): Promise<void> {
        await this.runStatusFlush();
        await this.emStatsFlusher.flushNow();
        await this.lifetimeFlusher.flushNow();
        await this.emCounterReadingFlusher.flushNow();
    }

    // Seeds the EM sync queue from already-loaded devices; idempotent
    async seedEmSyncFromDeviceCollector(): Promise<void> {
        // ShellyDevice is the only concrete AbstractDevice the factory produces
        await seedEmSyncFromDevices(
            connectionDevices.getAllDevices() as HandledDevice[]
        );
    }

    private handleConfigChangedEvent({
        shelly,
        component,
        event
    }: DeviceEventContext): void {
        this.onConfigChange(shelly, component, event.data);
    }

    private handleComponentLifecycle({
        shelly,
        evt,
        event
    }: DeviceEventContext): void {
        if (evt === 'component_added') {
            // Non-string target would throw and abort sibling events.
            if (typeof event.target !== 'string') {
                this.logger.warn(
                    'component_added with non-string target from %s — skipped',
                    shelly.shellyID
                );
                return;
            }
            this.logger.info('Component added', event.target);
            // Surface probe/compose failures instead of leaking an unhandled rejection
            Promise.resolve(shelly.fetchComponent(event.target)).catch(
                (err) => {
                    this.logger.warn(
                        'fetchComponent failed for %s on %s: %s',
                        event.target,
                        shelly.shellyID,
                        err instanceof Error ? err.message : String(err)
                    );
                }
            );
            return;
        }
        // component_removed
        if (typeof event.target !== 'string') {
            this.logger.warn(
                'component_removed with non-string target from %s — skipped',
                shelly.shellyID
            );
            return;
        }
        shelly.removeComponent(event.target);
    }

    private handleButtonEvent({
        shelly,
        component,
        evt,
        event
    }: DeviceEventContext): void {
        // The map only routes the nine BTHome action events here.
        if (!ShellyMessageHandler.isButtonEvent(evt)) return;
        shelly.forwardComponentEvent(component, evt);
        if (
            typeof component === 'string' &&
            component.startsWith('bthomedevice:')
        ) {
            shelly.rememberBTHomeRuntimeEvent(
                component,
                evt,
                event.idx ?? null,
                event.channel ?? null,
                event.ts ?? null
            );
        } else {
            shelly.setComponentStatus(component, {
                last_event: evt,
                last_event_idx: event.idx ?? 0,
                last_event_ts: event.ts
            });
        }
    }

    private handlePresenceTrack({
        shelly,
        component,
        evt,
        event
    }: DeviceEventContext): void {
        if (evt === 'track') {
            if (component === 'presence') {
                const objects = Array.isArray(event.object)
                    ? event.object.slice(0, PRESENCE_TRACK_MAX_OBJECTS)
                    : [];
                connectionDevices.emitShellyPresenceTrack(
                    shelly,
                    objects,
                    event.ts ?? 0
                );
            }
            return;
        }
        // no_track
        if (component === 'presence') {
            connectionDevices.emitShellyPresenceTrack(
                shelly,
                [],
                event.ts ?? 0
            );
        }
    }

    private handleBthomeDiscovery({
        shelly,
        evt,
        event
    }: DeviceEventContext): void {
        if (evt === 'device_discovered') {
            const addr = event?.device?.addr;
            if (typeof addr !== 'string') return;
            const rssi = resolveDiscoveryRssi(event);
            shelly.rememberBTHomeDiscovery({
                addr,
                localName: event.device.local_name ?? 'unknown',
                modelNumericId: event.device.shelly_mfdata?.model_id,
                rssi,
                ts: event.ts
            });
            connectionDevices.emitBTHomeDiscoveryResult(
                event.device.local_name ?? 'unknown',
                addr,
                shelly.shellyID,
                event.device.shelly_mfdata?.model_id,
                rssi
            );
            this.logger.info(
                'BTHome device discovered %s (%s) model_id:%s from %s',
                event.device.local_name ?? 'unknown',
                addr,
                event.device.shelly_mfdata?.model_id ?? 'n/a',
                shelly.shellyID
            );
            return;
        }
        this.logger.info(
            'BTHome discovery done',
            event.device_count,
            'for',
            shelly.shellyID
        );
        connectionDevices.emitShellyDiscoveryDone(
            shelly.shellyID,
            event.device_count
        );
    }

    private handleDaliEvent({shelly, evt, event}: DeviceEventContext): void {
        if (evt === 'scan_complete') {
            this.logger.info(
                'DALI scan complete on %s, cg_count: %d',
                shelly.shellyID,
                event.cg_count
            );
            shelly.setComponentStatus('dali', {cg_count: event.cg_count});
            return;
        }
        this.logger.info('DALI ping complete on %s', shelly.shellyID);
        // Patch status so frontend can detect completion reactively
        shelly.setComponentStatus('dali', {ping_complete_ts: event.ts});
    }

    private handleOta({shelly, evt, event}: DeviceEventContext): void {
        if (evt === 'ota_success') {
            this.handleOtaSuccess(shelly, event);
            return;
        }
        // ota_begin | ota_progress | ota_error — live progress broadcast.
        if (
            evt === 'ota_begin' ||
            evt === 'ota_progress' ||
            evt === 'ota_error'
        ) {
            connectionDevices.emitShellyOtaProgress(
                shelly,
                evt,
                event.progress_percent,
                event.msg
            );
        }
    }

    private handleSleepEvent({shelly, event}: DeviceEventContext): void {
        this.handleSleep(shelly, event);
    }

    private handleCameraMedia({
        shelly,
        component,
        evt,
        event,
        resolved
    }: DeviceEventContext): void {
        this.patchCameraMedia(shelly, component, evt, event);
        // Keep UI/bus parity with the old default-branch route.
        connectionDevices.emitDeviceEvent({
            device: shelly,
            raw: event,
            descriptor: toDeviceEventDescriptor(resolved)
        });
    }

    // A pushed meter record is EM history input; it is still forwarded like any other device event.
    private handleEmRecordPush(ctx: DeviceEventContext): void {
        acceptEmRecordPush({
            device: ctx.shelly,
            component: ctx.component,
            event: ctx.event
        });
        this.handleUnknownEvent(ctx);
    }

    // Forward kinds not in the dispatch map; count the firehose, diagnose unresolved once
    private handleUnknownEvent({
        shelly,
        component,
        evt,
        event,
        resolved
    }: DeviceEventContext): void {
        // Firehose volume: every event hitting default
        this.recorder.incrementCounter(CONN_METRIC.deviceEventDefaultRoute);
        if (!resolved) {
            // Genuinely-unknown volume; resolved events are forwarded silently.
            this.recorder.incrementCounter(CONN_METRIC.unknownDeviceEvent);
            const dedupeKey = unknownEventKey(component, evt);
            if (!this.loggedUnknownEvents.has(dedupeKey)) {
                this.loggedUnknownEvents.record(dedupeKey);
                this.logUnknownEventDiagnostic(shelly, component, evt, event);
            }
        }
        connectionDevices.emitDeviceEvent({
            device: shelly,
            raw: event,
            descriptor: toDeviceEventDescriptor(resolved)
        });
    }

    handleMessage(
        shelly: HandledDevice,
        res: ShellyMessageIncoming,
        req?: ShellyMessageData
    ) {
        // period updates
        evaluateEmSync(res, shelly);
        if (res.method === 'NotifyStatus') {
            // Skip malformed params rather than throw away the update.
            if (!isPlainObject(res.params)) {
                this.recorder.incrementCounter(
                    CONN_METRIC.notifyStatusMalformed
                );
                this.logger.warn(
                    'NotifyStatus with non-object params from %s — skipped',
                    shelly.shellyID
                );
                return;
            }
            // Patch first so the merge yields {path, prev, next}, avoiding a per-field last-value N+1
            const changes = this.patchStatus(shelly, res.params);
            this.statusSelectivePush(res, shelly, {
                changes,
                observation: 'live'
            });
        } else if (res.method === 'NotifyEvent') {
            if (
                typeof res.params?.events === 'object' &&
                Array.isArray(res.params.events)
            ) {
                for (const event of res.params.events) {
                    if (
                        event === null ||
                        typeof event !== 'object' ||
                        Array.isArray(event)
                    ) {
                        continue;
                    }

                    const {
                        event: evt,
                        component
                    }: {event: shelly_event_t; component: string} = event;

                    // Resolve once per event; the backend bus and default fall-through share it
                    const resolved = resolveEvent(shelly, component, evt);

                    // Backend-internal fan-out for every event; UI traffic uses the per-family emission
                    this.broadcastUmbrellaDeviceEvent(shelly, event, resolved);

                    // Unmapped kinds fall through to the default forwarder
                    const handler =
                        this.deviceEventHandlers[evt] ??
                        this.handleUnknownEvent.bind(this);
                    handler({shelly, component, evt, event, resolved});
                }
            }
        }

        connectionDevices.emitShellyMessage(shelly, res, req);
    }

    private patchStatus(
        shelly: HandledDevice,
        data: Record<string, unknown>
    ): PathChange[] {
        const patch: Record<string, unknown> = {};
        for (const key in data) {
            if (key === 'ts') continue;
            if (key.startsWith('presencezone:'))
                dropMalformedZoneReadings(data[key]);
            patch[key] = data[key];
        }
        return shelly.batchSetComponentStatus(patch, {
            tsEpochSec: typeof data.ts === 'number' ? data.ts : undefined
        });
    }

    // Hot path: just buffer the raw message + its merge diff (O(1), <1μs)
    statusSelectivePush(
        req: ShellyMessageIncoming,
        device: HandledDevice,
        diff: StatusDiff = {changes: [], observation: 'live'}
    ) {
        this.recorder.incrementCounter(CONN_METRIC.statusMessages);
        // Log deltas before the buffer drop guard so a full status buffer never costs an audit row
        connectionDevices.captureChanges({
            device,
            tsEpochSec: req.params.ts,
            changes: diff.changes,
            source: diff.observation === 'reconnect' ? 'reconnect' : 'device'
        });
        emCounterReadingLiveQueue.observe({
            deviceId: device.id,
            organizationId: connectionDevices.getDeviceOrg(device.shellyID),
            meterId: device.shellyID,
            params: req.params,
            status: device.status,
            receivedAtSec: Date.now() / 1000
        });
        const message: PendingMessage = {
            ts: req.params.ts,
            receivedAtSec: Math.floor(Date.now() / 1000),
            deviceId: device.id,
            shellyId: device.shellyID,
            organizationId: connectionDevices.getDeviceOrg(device.shellyID),
            params: req.params,
            changes: diff.changes,
            observation: diff.observation
        };
        if (this.pendingMessages.length >= tuning.status.queueMax) {
            this.statusDrops++;
            this.recorder.incrementCounter(CONN_METRIC.statusQueueDrops);
            this.spillOverflowMessage(message);
            return;
        }
        this.pendingMessages.push(message);
    }

    private queueStatusRow(
        msg: PendingMessage,
        row: {
            k: string;
            group: string;
            v: number;
            lastVal: unknown;
            statusTs: number;
        }
    ): void {
        this.status_push_queue.p_ts.push(row.statusTs);
        this.status_push_queue.p_id.push(msg.deviceId);
        this.status_push_queue.p_field.push(row.k);
        this.status_push_queue.p_field_group.push(row.group);
        this.status_push_queue.p_value.push(row.v);
        this.status_push_queue.p_prev_value.push(
            typeof row.lastVal === 'number' ? row.lastVal : row.v
        );
        const orgId = connectionDevices.getDeviceOrg(msg.shellyId);
        if (orgId) {
            this.statusQueueOrgIds.add(orgId);
            this.statusQueueSources.set(msg.deviceId, {
                deviceListId: msg.deviceId,
                externalId: msg.shellyId,
                organizationId: orgId,
                fence: this.fence.deviceFence(msg.shellyId)
            });
        }
    }

    // Cold path: each message's previous values come from its own merge diff, so no DB reads
    async processPendingMessages(batch: PendingMessage[]) {
        const numericRows: NumericRow[] = [];
        const eventRows: EventRow[] = [];
        for (const msg of batch) {
            if (
                this.statusQueueSources.has(msg.deviceId) &&
                this.statusQueueSources.get(msg.deviceId)?.organizationId !==
                    msg.organizationId
            ) {
                const older = this.takeStatusQueue();
                this.spillBatchSafely(
                    older.batch,
                    older.organizationIds,
                    older.sourceDevices
                );
            }
            // A full queue (a flush that cannot write) spills, so it stays bounded.
            const spill =
                this.status_push_queue.p_ts.length >= tuning.status.queueMax;
            const {ts: rawTs, ...components} = msg.params;
            const tsSec = toEpochSeconds(rawTs, msg.receivedAtSec);
            // Energy and sensor tiers store whole seconds; status rows keep ms.
            const statusTs = toEpochSecondsMs(rawTs, msg.receivedAtSec);
            const d = flattie(components);
            const previous = previousValues(msg.changes);
            try {
                for (const k of Object.keys(d)) {
                    const group = this.devicesHelpers.statusFieldGroup(k);
                    if (group === undefined) continue;

                    const v = d[k];
                    // Errored meter channels report null; skip non-finite so they don't poison the batch
                    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
                    const lastVal = previousValueOf(previous, k, v);
                    if (!spill)
                        this.queueStatusRow(msg, {
                            k,
                            group,
                            v,
                            lastVal,
                            statusTs
                        });

                    // Gated by tuning.energyClassifier; see energy-storage-reference.md section 7.3
                    const componentKey = extractComponentKey(k);
                    const fieldName = extractFieldName(k);
                    this.routeEnergyRow({
                        componentKey,
                        fieldName,
                        deviceId: msg.deviceId,
                        organizationId: msg.organizationId,
                        shellyId: msg.shellyId,
                        value: v,
                        lastValue: lastVal,
                        ts: tsSec
                    });
                    recordEmLiveDebugValue({
                        deviceId: msg.deviceId,
                        componentKey,
                        fieldName,
                        value: v,
                        ts: tsSec
                    });

                    // Captured like energy so it is independent of the flush mode (direct or redis-first)
                    const numeric =
                        this.devicesHelpers.classifyNativeNumeric(k);
                    if (numeric) {
                        numericRows.push({
                            device: msg.deviceId,
                            organizationId: msg.organizationId,
                            source: resolveNativeSensorSource(
                                msg.shellyId,
                                numeric.channel,
                                numeric.embedded,
                                this.devicesHelpers
                            ),
                            kind: numeric.kind,
                            channel: numeric.channel,
                            ts: tsSec,
                            val: v
                        });
                    }
                }
                // msg.changes is this message's merge diff, so a leaf in it is the edge; no false re-fire
                this.captureNativeBinaryEvents(msg, tsSec, eventRows);
            } catch (e) {
                this.logger.error('Collect device status', {err: e});
            }
            if (spill) this.spillOverflowMessage(msg);
        }
        // Detached from the flush; redis-first keeps sensor batches durable until PG confirms
        fireAndForget('sensor-capture', () =>
            connectionDevices.captureSensorRows(
                {numeric: numericRows, events: eventRows},
                {callDb: rawCall}
            )
        );
    }

    // The merge diff already says which leaves flipped; no need to re-derive change detection
    private captureNativeBinaryEvents(
        msg: PendingMessage,
        tsSec: number,
        eventRows: EventRow[]
    ): void {
        if (msg.observation === 'reconnect') {
            for (const [component, status] of Object.entries(msg.params)) {
                const binary = classifyNativeBinary(component);
                if (
                    !binary?.componentLeaf ||
                    (binary.kind !== 'flood' && binary.kind !== 'smoke') ||
                    !isPlainObject(status)
                )
                    continue;
                const state = toNativeBinaryState(status[binary.componentLeaf]);
                if (state === null) continue;
                eventRows.push({
                    device: msg.deviceId,
                    organizationId: msg.organizationId,
                    source: resolveNativeSensorSource(
                        msg.shellyId,
                        binary.channel,
                        false,
                        this.devicesHelpers
                    ),
                    kind: binary.kind,
                    channel: binary.channel,
                    ts: tsSec,
                    state,
                    observation: 'reconnect'
                });
            }
            return;
        }
        for (const change of msg.changes) {
            const binary = classifyNativeBinary(change.path);
            if (!binary) continue;
            const value = binary.componentLeaf
                ? isPlainObject(change.next)
                    ? change.next[binary.componentLeaf]
                    : undefined
                : change.next;
            const state = toNativeBinaryState(value);
            if (state === null) continue;
            eventRows.push({
                device: msg.deviceId,
                organizationId: msg.organizationId,
                source: resolveNativeSensorSource(
                    msg.shellyId,
                    binary.channel,
                    false,
                    this.devicesHelpers
                ),
                kind: binary.kind,
                channel: binary.channel,
                ts: tsSec,
                state
            });
        }
    }

    private traceOnce(key: string, emit: () => void): void {
        if (this.energyDomainTraced.has(key)) return;
        this.energyDomainTraced.record(key);
        emit();
    }

    // Exported so the BTHome hook routes MCB readings through the same energy-row entry point
    routeEnergyRow(row: EnergyRowInput): void {
        const captured = captureEnergyRow(row, {
            onRowResolved: this.onEnergyRowResolved,
            legacyResolve,
            parity: this.observabilityParitySink,
            componentConfigResolver: this.componentConfigResolver,
            componentSignalResolver: this.componentSignalResolver,
            acMinVoltage: tuning.energyClassifier.acMinVoltage
        });
        if (!captured) {
            this.logger.error(
                'Energy capture is not wired; dropped %s.%s for %s',
                row.componentKey,
                row.fieldName,
                row.shellyId
            );
        }
    }

    private async onConfigChange(
        shelly: HandledDevice,
        key: string,
        _config: unknown
    ) {
        const {type, id} = this.devicesHelpers.parseComponentKey(key);
        await this.configRefreshFlight.run(`${shelly.shellyID}:${key}`, () =>
            this.refreshComponentConfig(shelly, {key, type, id})
        );
        if (type === 'sys') {
            await this.refreshDeviceInfo(shelly);
        }
    }

    private async refreshComponentConfig(
        shelly: HandledDevice,
        component: ComponentRef
    ): Promise<void> {
        const method = findGetConfigMethod(shelly, component.type);
        if (!method) {
            this.logger.warn(
                'device %s reports no %s.GetConfig — config refresh for %s skipped',
                shelly.shellyID,
                component.type,
                component.key
            );
            return;
        }
        try {
            // Use id !== undefined instead of id && to handle id=0 correctly
            const latestConfig = await shelly.sendRPC(
                method,
                component.id !== undefined ? {id: component.id} : undefined,
                false,
                AbortSignal.timeout(tuning.rpc.initProbeTimeoutMs)
            );
            shelly.setComponentConfig(component.key, latestConfig);
            // Same-cfg_rev refreshes must also invalidate so the classifier re-reads name/unit/obj_id
            invalidateEnergyClassifierDevice(shelly.shellyID);
        } catch (error) {
            this.logger.error(
                'Error getting config for %s -> %s',
                component.key,
                error
            );
        }
    }

    // Separate so a GetConfig failure can't suppress the device-info refresh.
    private async refreshDeviceInfo(shelly: HandledDevice): Promise<void> {
        try {
            const info = await shelly.sendRPC('Shelly.GetDeviceInfo');
            shelly.setInfo(info);
        } catch (error) {
            this.logger.error('Error getting device info -> %s', error);
        }
        this.invalidateEventCatalogOnCfgRevJump(shelly);
    }

    // Stamp latest media on camera status; searchable history needs a media store, not built
    private patchCameraMedia(
        shelly: HandledDevice,
        component: string,
        evt: string,
        event: Record<string, unknown>
    ): void {
        if (!component.startsWith('camera:')) return;
        shelly.setComponentStatus(component, {
            last_media: {
                event: evt,
                rec_id: event.rec_id ?? null,
                media_id: event.media_id ?? null,
                mime_type: event.mime_type ?? null,
                ts: event.ts ?? null
            }
        });
    }

    private handleOtaSuccess(
        shelly: HandledDevice,
        event: Record<string, unknown>
    ): void {
        this.invalidateCatalogAfterOta(shelly);
        connectionDevices.emitShellyOtaProgress(
            shelly,
            'ota_success',
            event.progress_percent as number | undefined,
            event.msg as string | undefined
        );
    }

    private invalidateCatalogAfterOta(shelly: HandledDevice): void {
        shelly.setEventCatalog(undefined);
    }

    private handleSleep(
        shelly: HandledDevice,
        event: Record<string, unknown>
    ): void {
        shelly.setLastSeenSleeping(sleepTimestampMs(event));
    }

    private invalidateEventCatalogOnCfgRevJump(shelly: HandledDevice): void {
        const current = currentCfgRev(shelly);
        if (current === undefined) return;
        const prior = this.priorCfgRev.get(shelly);
        this.priorCfgRev.set(shelly, current);
        if (cfgRevJumped(prior, current) && shelly.eventCatalog) {
            this.invalidateCatalogForCfgRev(shelly, prior!, current);
        }
    }

    private invalidateCatalogForCfgRev(
        shelly: HandledDevice,
        prior: number,
        current: number
    ): void {
        shelly.setEventCatalog(undefined);
        invalidateEnergyClassifierDevice(shelly.shellyID);
        this.logger.info(
            'cfg_rev jumped %d→%d on %s — eventCatalog + energy classifier cache invalidated',
            prior,
            current,
            shelly.shellyID
        );
    }

    private static isButtonEvent(
        evt: shelly_event_t
    ): evt is BTHomeActionEvent {
        return (ShellyMessageHandler.BUTTON_EVENTS as ReadonlySet<string>).has(
            evt
        );
    }
}
