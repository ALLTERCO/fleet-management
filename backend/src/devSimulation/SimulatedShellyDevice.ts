import {createHash} from 'node:crypto';

import {
    BLU_TRV_MODEL_ID,
    bluHeartbeatFloorSec,
    bthomeObjectInfos
} from '../modules/devices/application/services/BTHomeData';
import {EM_DEVICE_HISTORY_SECONDS} from '../platform/config/energy';
import {
    DEFAULT_POWER_FACTOR,
    EM_PHASES,
    NOMINAL_VOLTAGE_V,
    round
} from './electrical';
import {oasisPrecipitationMm, soilMoisturePct} from './scenarios';
import {buildTelemetryPatch, virtualRoles} from './telemetry';

import type {
    ExpandedDeviceProfile,
    JsonObject,
    SimulatorComponent,
    SimulatorNotification,
    SimulatorRpcRequest,
    SimulatorRpcResponse,
    SimulatorRpcResult
} from './types';

const INVALID_ARGUMENT = -103;
const NOT_FOUND = -105;
// Real Gen2+ firmware answers an unknown method with 404 "No handler for <method>".
const METHOD_NOT_FOUND = 404;
const COMPONENT_PAGE_SIZE = 10;
export const EM_DATA_PERIOD_SECONDS = 60;
export const BLU_STATE_CHANGE_MAX_INTERVAL_MS = 60_000;
// Real Shelly EM meters keep 60 days of 1-minute records on-device.
export const EM_DATA_RETENTION_SECONDS = EM_DEVICE_HISTORY_SECONDS;
// Real meters stop adding rows once the answer text would pass a byte size,
// not a row count. Measured on a Pro EM-50 (fw 1.7.4) and a Mini EM G4 (fw 1.7.0),
// next_record_ts not counted; test/fixtures/devices/em1data-real-answers.json.
export const EM_DATA_ANSWER_MAX_BYTES = 3168;
export const NET_ENERGY_ANSWER_MAX_BYTES = 3084;
// EMData/EM1Data.GetNetEnergies accepts only these periods (shelly-api-docs).
const NET_ENERGY_PERIODS = [300, 900, 1800, 3600];

// Per-phase fields a real Pro 3EM returns from EMData.GetData, in order.
// Source: shelly-api-docs EMData.GetData (16 per phase + 3 neutral currents =
// 51 keys). Note there is NO `{p}_total_current` — real firmware exposes
// max/min/avg current only.
const EM_PHASE_FIELDS = [
    'total_act_energy',
    'fund_act_energy',
    'total_act_ret_energy',
    'fund_act_ret_energy',
    'lag_react_energy',
    'lead_react_energy',
    'max_act_power',
    'min_act_power',
    'max_aprt_power',
    'min_aprt_power',
    'max_voltage',
    'min_voltage',
    'avg_voltage',
    'max_current',
    'min_current',
    'avg_current'
] as const;
const EM_NEUTRAL_FIELDS = [
    'n_max_current',
    'n_min_current',
    'n_avg_current'
] as const;
// Fields EM1Data.GetData returns for a single-phase meter, in order.
// Source: shelly-api-docs EM1Data.GetData (14 keys).
const EM1_DATA_FIELDS = [
    'total_act_energy',
    'total_act_ret_energy',
    'lag_react_energy',
    'lead_react_energy',
    'max_act_power',
    'min_act_power',
    'max_aprt_power',
    'min_aprt_power',
    'max_voltage',
    'min_voltage',
    'avg_voltage',
    'max_current',
    'min_current',
    'avg_current'
] as const;
// RGBCCT.Set carries `mode`; it is state, not just config.
const SET_STATE_FIELDS = [
    'brightness',
    'rgb',
    'white',
    'temp',
    'ct',
    'mode',
    'target_C',
    'value'
] as const;

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bluetoothModel(
    identityKey: string,
    config: JsonObject
): string | undefined {
    if (identityKey.startsWith('blutrv:')) {
        return typeof config.model === 'string'
            ? config.model
            : BLU_TRV_MODEL_ID;
    }
    const meta = isObject(config.meta) ? config.meta : {};
    return typeof meta.modelId === 'string' ? meta.modelId : undefined;
}

// The catalog cadence drives each gateway; slow state changes are checked every minute.
export function bluetoothSimulationTickMs(
    profile: ExpandedDeviceProfile
): number | null {
    let intervalMs: number | null = null;
    for (const [key, config] of Object.entries(profile.config)) {
        if (!key.startsWith('bthomedevice:') && !key.startsWith('blutrv:')) {
            continue;
        }
        const cadenceSec = bluHeartbeatFloorSec(
            bluetoothModel(key, config) ?? ''
        );
        const candidateMs = Math.min(
            cadenceSec === null
                ? BLU_STATE_CHANGE_MAX_INTERVAL_MS
                : cadenceSec * 1000,
            BLU_STATE_CHANGE_MAX_INTERVAL_MS
        );
        intervalMs =
            intervalMs === null
                ? candidateMs
                : Math.min(intervalMs, candidateMs);
    }
    return intervalMs;
}

function numberOr(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback;
}

function clone<T>(value: T): T {
    return structuredClone(value);
}

// Live-run controls. They reach the device through Fleet Manager's Device.Call
// relay like any RPC, so a harness needs no side channel into the simulator.
const INJECTION_METHODS = ['Sim.SetStatus', 'Sim.Disconnect'] as const;

function mergeObject(target: JsonObject, patch: JsonObject): void {
    for (const [key, value] of Object.entries(patch)) {
        if (isObject(value) && isObject(target[key])) {
            mergeObject(target[key] as JsonObject, value);
            continue;
        }
        target[key] = clone(value);
    }
}

// GetData keys of a meter data component, in the documented order.
function recordKeys(namespace: string): string[] {
    return namespace === 'emdata'
        ? [
              ...EM_PHASES.flatMap((phase) =>
                  EM_PHASE_FIELDS.map((field) => `${phase}_${field}`)
              ),
              ...EM_NEUTRAL_FIELDS
          ]
        : [...EM1_DATA_FIELDS];
}

// Decimals firmware prints for a record key, measured on EM1Data; on EMData they give 6 rows per GetData answer, within the 6 to 7 a Pro 3EM sent (decision simulator-fault-injection).
function firmwareDecimals(key: string): number {
    if (key.includes('energy')) return 4;
    return key.includes('power') ? 1 : 3;
}

// One row as firmware prints it: fixed decimals, and GetData rows end in ' ]'.
function firmwareRowBytes(
    row: number[],
    keys: string[],
    period: number
): number {
    const text = row
        .map((value, i) => value.toFixed(firmwareDecimals(keys[i])))
        .join(',');
    return text.length + (period === EM_DATA_PERIOD_SECONDS ? 3 : 2);
}

function firmwareBlockHeaderBytes(ts: number, period: number): number {
    return `{"ts": ${ts},"period": ${period},"values":[]}`.length;
}

// Length of a GetData/GetNetEnergies answer as firmware prints it, without
// next_record_ts. keys name the row columns even when the answer omits them.
export function emDataAnswerBytes(
    answer: {
        keys?: string[];
        data: Array<{ts: number; period: number; values: number[][]}>;
    },
    keys: string[]
): number {
    const head = JSON.stringify(
        answer.keys ? {keys: answer.keys, data: []} : {data: []}
    ).length;
    return answer.data.reduce(
        (total, block, i) =>
            total +
            (i > 0 ? 1 : 0) +
            firmwareBlockHeaderBytes(block.ts, block.period) +
            block.values.reduce(
                (sum, row, j) =>
                    sum +
                    (j > 0 ? 1 : 0) +
                    firmwareRowBytes(row, keys, block.period),
                0
            ),
        head
    );
}

class SimulatorRpcError extends Error {
    constructor(
        readonly code: number,
        message: string
    ) {
        super(message);
    }
}

function idNotFound(id: number): SimulatorRpcError {
    return new SimulatorRpcError(
        NOT_FOUND,
        `Argument 'id', value ${id} not found!`
    );
}

function namespaceFromMethod(method: string): string {
    return method.slice(0, method.indexOf('.')).toLowerCase();
}

function componentKey(method: string, params: JsonObject): string {
    const namespace = namespaceFromMethod(method);
    return typeof params.id === 'number'
        ? `${namespace}:${params.id}`
        : namespace;
}

function responseFor(input: {
    deviceID: string;
    request: SimulatorRpcRequest;
    result: unknown;
}): SimulatorRpcResponse {
    return {
        id: input.request.id,
        src: input.deviceID,
        ...(input.request.src ? {dst: input.request.src} : {}),
        result: input.result
    };
}

function errorFor(input: {
    deviceID: string;
    request: SimulatorRpcRequest;
    code: number;
    message: string;
}): SimulatorRpcResponse {
    return {
        id: input.request.id,
        src: input.deviceID,
        ...(input.request.src ? {dst: input.request.src} : {}),
        error: {code: input.code, message: input.message}
    };
}

// Household and small-commercial loads run inside this power factor band.
const RECORD_PF_MIN = 0.8;
const RECORD_PF_MAX = 0.98;

// The profile's own pf is the configured one; records never drift off it.
function recordPowerFactor(configured: unknown): number {
    const pf = typeof configured === 'number' ? configured : NaN;
    const value = Number.isFinite(pf) && pf > 0 ? pf : DEFAULT_POWER_FACTOR;
    return Math.min(RECORD_PF_MAX, Math.max(RECORD_PF_MIN, value));
}

// Every third channel or phase runs leading (capacitive); the rest lag.
function isLeadingChannel(index: number): boolean {
    return index % 3 === 2;
}

type RequestHandler = (request: SimulatorRpcRequest) => SimulatorRpcResult;

export class SimulatedShellyDevice {
    readonly #profile: ExpandedDeviceProfile;
    readonly #telemetryBaseline: Record<string, JsonObject>;
    readonly #methods: Map<string, string>;
    readonly #shellyHandlers: ReadonlyMap<string, RequestHandler>;
    readonly #systemHandlers: ReadonlyMap<string, RequestHandler>;
    readonly #componentHandlers: ReadonlyMap<string, RequestHandler>;
    readonly #schedules = new Map<number, JsonObject>();
    readonly #webhooks = new Map<number, JsonObject>();
    readonly #bluEventAt = new Map<string, number>();
    readonly #bluHeartbeatAt = new Map<string, number>();
    #nextScheduleId = 1;
    #nextWebhookId = 1;
    #lastTelemetryAtMs: number | undefined;
    #pinned = new Map<string, Set<string>>();
    #disconnectSeconds: number | null = null;
    // How far back this meter holds 1-minute records. Real hardware keeps 60
    // days; tests shorten it to bound the backlog they have to drain.
    readonly #energyHistorySeconds: number;
    readonly #nowMs: () => number;
    readonly #bluBunched: boolean;
    // Share of minute record pushes left unsent, as real meters miss some.
    readonly #recordPushDropShare: number;
    readonly #random: () => number;
    #lastPushedRecordTs: number | undefined;
    // Power-loss windows: the meter saved no record for these minutes.
    readonly #recordGaps: ReadonlyArray<{fromTs: number; toTs: number}>;
    // Per data component: first minute kept after its DeleteAllData.
    readonly #recordsFromTs = new Map<string, number>();

    constructor(
        profile: ExpandedDeviceProfile,
        options: {
            energyHistorySeconds?: number;
            nowMs?: () => number;
            /** Every BLU child due on the same tick: a stress shape, not a real fleet. */
            bluBunched?: boolean;
            /** 0..1 share of per-minute record pushes not sent. */
            recordPushDropShare?: number;
            random?: () => number;
            /** Power-loss windows in UNIX seconds, toTs exclusive: no records saved. */
            recordGaps?: ReadonlyArray<{fromTs: number; toTs: number}>;
        } = {}
    ) {
        this.#recordGaps = options.recordGaps ?? [];
        for (const gap of this.#recordGaps) {
            if (!(gap.fromTs < gap.toTs)) {
                throw new Error('record gap must end after it starts');
            }
        }
        this.#energyHistorySeconds =
            options.energyHistorySeconds ?? EM_DATA_RETENTION_SECONDS;
        this.#nowMs = options.nowMs ?? Date.now;
        this.#bluBunched = options.bluBunched ?? false;
        this.#recordPushDropShare = options.recordPushDropShare ?? 0;
        if (
            !(this.#recordPushDropShare >= 0 && this.#recordPushDropShare <= 1)
        ) {
            throw new Error('record push drop share must be between 0 and 1');
        }
        this.#random = options.random ?? Math.random;
        this.#profile = clone(profile);
        this.#telemetryBaseline = clone(profile.status);
        this.#methods = new Map(
            profile.methods.map((method) => [method.toLowerCase(), method])
        );
        // Fault injection is answered but never advertised: Shelly.ListMethods
        // stays what the real firmware would say.
        for (const method of INJECTION_METHODS) {
            this.#methods.set(method.toLowerCase(), method);
        }
        this.#shellyHandlers = new Map<string, RequestHandler>([
            [
                'Shelly.GetDeviceInfo',
                (request) =>
                    this.#success(request, {result: this.#deviceInfo()})
            ],
            [
                'Shelly.GetStatus',
                (request) =>
                    this.#success(request, {
                        result: clone(this.#profile.status)
                    })
            ],
            [
                'Shelly.GetConfig',
                (request) =>
                    this.#success(request, {
                        result: clone(this.#profile.config)
                    })
            ],
            [
                'Shelly.ListMethods',
                (request) =>
                    this.#success(request, {
                        result: {methods: [...this.#profile.methods]}
                    })
            ],
            ['Shelly.ListProfiles', (request) => this.#listProfiles(request)],
            ['Shelly.SetProfile', (request) => this.#setProfile(request)],
            ['Shelly.GetComponents', (request) => this.#getComponents(request)],
            ['Sim.SetStatus', (request) => this.#injectStatus(request)],
            ['Sim.Disconnect', (request) => this.#requestDisconnect(request)]
        ]);
        this.#systemHandlers = new Map<string, RequestHandler>([
            ['Schedule.List', (request) => this.#listSchedules(request)],
            ['Schedule.Create', (request) => this.#createSchedule(request)],
            ['Schedule.Update', (request) => this.#updateSchedule(request)],
            ['Schedule.Delete', (request) => this.#deleteSchedule(request)],
            [
                'Schedule.DeleteAll',
                (request) => this.#deleteAllSchedules(request)
            ],
            ['Webhook.List', (request) => this.#listWebhooks(request)],
            [
                'Webhook.ListSupported',
                (request) => this.#listSupportedWebhooks(request)
            ],
            [
                'Webhook.ListAllSupported',
                (request) => this.#listAllSupportedWebhooks(request)
            ],
            ['Webhook.Create', (request) => this.#createWebhook(request)],
            ['Webhook.Update', (request) => this.#updateWebhook(request)],
            ['Webhook.Delete', (request) => this.#deleteWebhook(request)],
            [
                'Webhook.DeleteAll',
                (request) => this.#deleteAllWebhooks(request)
            ],
            [
                'BTHome.DeleteDevice',
                (request) => this.#deleteBTHomeDevice(request)
            ]
        ]);
        this.#componentHandlers = new Map<string, RequestHandler>([
            ['GetStatus', (request) => this.#getStatus(request)],
            ['GetConfig', (request) => this.#getConfig(request)],
            ['GetData', (request) => this.#getEnergyData(request)],
            ['GetRecords', (request) => this.#getRecords(request)],
            ['GetNetEnergies', (request) => this.#getNetEnergies(request)],
            ['DeleteAllData', (request) => this.#deleteAllData(request)],
            ['ResetCounters', (request) => this.#resetCounters(request)],
            ['SetConfig', (request) => this.#setConfig(request)],
            ['Set', (request) => this.#setState(request)],
            ['Trigger', (request) => this.#triggerButton(request)],
            ['Toggle', (request) => this.#toggle(request)],
            ['Open', (request) => this.#moveCover(request, 100)],
            ['Close', (request) => this.#moveCover(request, 0)],
            ['Stop', (request) => this.#stopCover(request)],
            ['GoToPosition', (request) => this.#goToCoverPosition(request)],
            ['Mute', (request) => this.#muteAlarm(request)],
            ['Call', (request) => this.#callBluTrv(request)],
            ['CheckForUpdates', (request) => this.#checkBluTrvUpdates(request)],
            [
                'UpdateFirmware',
                (request) => this.#updateBluTrvFirmware(request)
            ],
            ['Delete', (request) => this.#deleteBluTrv(request)]
        ]);
    }

    get shellyID(): string {
        return this.#profile.shellyID;
    }

    get profile(): ExpandedDeviceProfile {
        return clone(this.#profile);
    }

    // A real device keeps metering while disconnected, so a reconnect catches up the gap.
    initialNotification(nowMs = Date.now()): SimulatorNotification {
        const hasRunBefore = this.#lastTelemetryAtMs !== undefined;
        if (hasRunBefore) this.#advanceTelemetry(nowMs);
        this.#lastTelemetryAtMs = nowMs;
        this.#stampBluetoothStatus(nowMs);
        return {
            method: this.#profile.initialNotificationMethod,
            src: this.shellyID,
            params: clone(this.#profile.status)
        };
    }

    telemetryNotification(nowMs = Date.now()): SimulatorNotification | null {
        const patch = this.#advanceTelemetry(nowMs);
        if (Object.keys(patch).length === 0) return null;
        return this.#statusNotification({ts: nowMs / 1000, ...patch});
    }

    // One physics step shared by the live tick and the reconnect catch-up.
    #advanceTelemetry(nowMs: number): JsonObject {
        const previousAtMs = this.#lastTelemetryAtMs ?? nowMs;
        const elapsedSeconds = Math.max(0, (nowMs - previousAtMs) / 1000);
        this.#lastTelemetryAtMs = Math.max(previousAtMs, nowMs);
        const patch = buildTelemetryPatch({
            baseline: this.#telemetryBaseline,
            status: this.#profile.status,
            elapsedSeconds,
            nowMs,
            fixture: this.#profile.fixture,
            premises: this.#profile.premises,
            solar: this.#profile.solar,
            roles: virtualRoles(this.#profile.config)
        });
        this.#dropPinned(patch);
        if (Object.keys(patch).length > 0)
            mergeObject(this.#profile.status, patch);
        return patch;
    }

    get hasRecordComponents(): boolean {
        return this.#recordComponents().length > 0;
    }

    // The meter pushes each record when it saves it: once per completed
    // minute, values in GetData key order, no keys. Dropped pushes stay
    // available through GetData.
    recordPushNotification(
        nowMs = this.#nowMs()
    ): SimulatorNotification | null {
        const period = EM_DATA_PERIOD_SECONDS;
        const nowS = nowMs / 1000;
        const minuteTs = Math.floor(nowS / period) * period - period;
        if (
            this.#lastPushedRecordTs !== undefined &&
            minuteTs <= this.#lastPushedRecordTs
        ) {
            return null;
        }
        this.#lastPushedRecordTs = minuteTs;
        const events = this.#recordComponents()
            .filter(({component}) =>
                this.#heldSpans(component, nowMs).some(
                    (span) => span.from <= minuteTs && minuteTs < span.to
                )
            )
            .filter(() => this.#random() >= this.#recordPushDropShare)
            .map(({component, namespace, id}) => ({
                component,
                id,
                event: 'data',
                ts: nowS,
                data: [
                    {
                        ts: minuteTs,
                        period,
                        values: [this.#recordRow(namespace, id)]
                    }
                ]
            }));
        if (events.length === 0) return null;
        return {
            method: 'NotifyEvent',
            src: this.shellyID,
            params: {ts: nowS, events}
        };
    }

    #recordComponents(): Array<{
        component: string;
        namespace: string;
        id: number;
    }> {
        return Object.keys(this.#profile.status).flatMap((component) => {
            const match = /^(emdata|em1data):(\d+)$/.exec(component);
            return match
                ? [{component, namespace: match[1], id: Number(match[2])}]
                : [];
        });
    }

    /** Seconds a Sim.Disconnect asked for, once; null when none is pending. */
    takeDisconnectRequest(): number | null {
        const seconds = this.#disconnectSeconds;
        this.#disconnectSeconds = null;
        return seconds;
    }

    // An injected reading is pinned: the physics keeps moving every other
    // field, but never overwrites what the operator forced.
    #dropPinned(patch: JsonObject): void {
        for (const [key, fields] of this.#pinned) {
            const component = patch[key];
            if (!isObject(component)) continue;
            for (const field of fields) delete component[field];
            if (Object.keys(component).length === 0) delete patch[key];
        }
    }

    #injectStatus(request: SimulatorRpcRequest): SimulatorRpcResult {
        const patch = request.params?.patch;
        if (!isObject(patch)) throw new Error('patch must be an object');
        const applied: string[] = [];
        for (const [key, fields] of Object.entries(patch)) {
            if (!isObject(fields)) {
                throw new Error(`${key} must be an object of fields`);
            }
            const status = this.#requireStatus(key);
            mergeObject(status, fields);
            const pinned = this.#pinned.get(key) ?? new Set<string>();
            for (const field of Object.keys(fields)) pinned.add(field);
            this.#pinned.set(key, pinned);
            applied.push(key);
        }
        return this.#success(request, {
            result: {applied},
            notifications: [this.#statusNotification(clone(patch))]
        });
    }

    // Unpair a BLU device: the device and every sensor that rides its address
    // leave config and status, and the gateway announces each removal the way
    // firmware does, so a listener drops them too.
    #deleteBTHomeDevice(request: SimulatorRpcRequest): SimulatorRpcResult {
        const id = request.params?.id;
        if (typeof id !== 'number') throw new Error('numeric id is required');
        const deviceKey = `bthomedevice:${id}`;
        const deviceConfig = this.#profile.config[deviceKey];
        if (!isObject(deviceConfig)) {
            throw new Error(`unknown component: ${deviceKey}`);
        }
        const addr = deviceConfig.addr;
        const removed = [
            deviceKey,
            ...Object.keys(this.#profile.config).filter((key) => {
                if (!key.startsWith('bthomesensor:')) return false;
                const sensor = this.#profile.config[key];
                return isObject(sensor) && sensor.addr === addr;
            })
        ];
        for (const key of removed) {
            delete this.#profile.config[key];
            delete this.#profile.status[key];
            delete this.#telemetryBaseline[key];
            this.#bluEventAt.delete(key);
            this.#bluHeartbeatAt.delete(key);
            this.#pinned.delete(key);
        }
        const ts = this.#nowMs() / 1000;
        return this.#success(request, {
            result: {},
            notifications: [
                {
                    method: 'NotifyEvent',
                    src: this.shellyID,
                    params: {
                        ts,
                        events: removed.map((target) => ({
                            component: 'sys',
                            event: 'component_removed',
                            target,
                            ts
                        }))
                    }
                }
            ]
        });
    }

    #requestDisconnect(request: SimulatorRpcRequest): SimulatorRpcResult {
        const seconds = request.params?.seconds;
        if (typeof seconds !== 'number' || !(seconds > 0)) {
            throw new Error('seconds must be a positive number');
        }
        this.#disconnectSeconds = seconds;
        return this.#success(request, {result: {seconds}});
    }

    get hasBluetoothComponents(): boolean {
        return Object.keys(this.#profile.config).some(
            (key) =>
                key.startsWith('bthomedevice:') || key.startsWith('blutrv:')
        );
    }

    bluetoothHeartbeatNotification(
        nowMs = Date.now()
    ): SimulatorNotification | null {
        const params: JsonObject = {};
        for (const [key, config] of Object.entries(this.#profile.config)) {
            if (
                !key.startsWith('bthomedevice:') &&
                !key.startsWith('blutrv:')
            ) {
                continue;
            }
            if (
                !this.#bluNotificationDue(
                    this.#bluHeartbeatAt,
                    key,
                    config,
                    nowMs
                )
            ) {
                continue;
            }
            this.#addBluetoothStatus(params, key, config, nowMs);
        }
        return Object.keys(params).length > 0
            ? this.#statusNotification(params)
            : null;
    }

    bluetoothEventNotification(
        nowMs = Date.now()
    ): SimulatorNotification | null {
        const events: JsonObject[] = [];
        const timestamp = nowMs / 1000;
        for (const [key, config] of Object.entries(this.#profile.config)) {
            if (!key.startsWith('bthomedevice:')) continue;
            if (
                !this.#bluNotificationDue(
                    this.#bluEventAt,
                    key,
                    config,
                    nowMs,
                    BLU_STATE_CHANGE_MAX_INTERVAL_MS / 1000
                )
            ) {
                continue;
            }
            const sensors = this.#bthomeEventSensors(config.addr, timestamp);
            if (Object.keys(sensors).length === 0) continue;
            events.push({
                component: key,
                event: 'sensor_update',
                ts: timestamp,
                sensors
            });
        }
        return events.length > 0
            ? {
                  method: 'NotifyEvent',
                  src: this.shellyID,
                  params: {ts: timestamp, events}
              }
            : null;
    }

    handleRequest(request: SimulatorRpcRequest): SimulatorRpcResult {
        const canonicalMethod = this.#methods.get(request.method.toLowerCase());
        if (!canonicalMethod) {
            return this.#error(request, {
                code: METHOD_NOT_FOUND,
                message: `No handler for ${request.method}`
            });
        }

        const normalized = {...request, method: canonicalMethod};
        try {
            return this.#dispatch(normalized);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : 'invalid arguments';
            const code =
                error instanceof SimulatorRpcError
                    ? error.code
                    : INVALID_ARGUMENT;
            return this.#error(normalized, {code, message});
        }
    }

    #dispatch(request: SimulatorRpcRequest): SimulatorRpcResult {
        const handler =
            this.#shellyHandlers.get(request.method) ??
            this.#systemHandlers.get(request.method);
        return handler ? handler(request) : this.#dispatchComponent(request);
    }

    #dispatchComponent(request: SimulatorRpcRequest): SimulatorRpcResult {
        const operation = request.method.slice(request.method.indexOf('.') + 1);
        const handler = this.#componentHandlers.get(operation);
        if (!handler) throw new Error(`unsupported operation: ${operation}`);
        return handler(request);
    }

    #listProfiles(request: SimulatorRpcRequest): SimulatorRpcResult {
        return this.#success(request, {
            result: {profiles: clone(this.#profile.profiles ?? {})}
        });
    }

    #setProfile(request: SimulatorRpcRequest): SimulatorRpcResult {
        const name = request.params?.name;
        if (typeof name !== 'string' || !this.#profile.profiles?.[name]) {
            throw new Error('unknown profile');
        }
        return this.#success(request, {result: {}});
    }

    #listSchedules(request: SimulatorRpcRequest): SimulatorRpcResult {
        return this.#success(request, {
            result: {jobs: [...this.#schedules.values()].map(clone)}
        });
    }

    #createSchedule(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (
            typeof params.timespec !== 'string' ||
            !Array.isArray(params.calls)
        ) {
            throw new Error('timespec and calls are required');
        }
        const id = this.#nextScheduleId++;
        this.#schedules.set(id, {
            id,
            enable: params.enable ?? true,
            timespec: params.timespec,
            calls: clone(params.calls)
        });
        return this.#success(request, {result: {id}});
    }

    #updateSchedule(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#updateStored(this.#schedules, request.params ?? {});
        return this.#success(request, {result: {}});
    }

    #deleteSchedule(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#deleteStored(this.#schedules, request.params ?? {});
        return this.#success(request, {result: {}});
    }

    #deleteAllSchedules(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#schedules.clear();
        return this.#success(request, {result: {}});
    }

    #listWebhooks(request: SimulatorRpcRequest): SimulatorRpcResult {
        return this.#success(request, {
            result: {hooks: [...this.#webhooks.values()].map(clone)}
        });
    }

    #listSupportedWebhooks(request: SimulatorRpcRequest): SimulatorRpcResult {
        return this.#success(request, {
            result: {events: ['switch.on', 'switch.off', 'input.toggle']}
        });
    }

    #listAllSupportedWebhooks(
        request: SimulatorRpcRequest
    ): SimulatorRpcResult {
        const componentTypes = new Set(
            [
                ...Object.keys(this.#profile.config),
                ...Object.keys(this.#profile.status)
            ].map((key) => key.split(':')[0])
        );
        const types: Array<Record<string, JsonObject>> = [];
        if (componentTypes.has('switch')) {
            types.push({'switch.on': {attrs: []}}, {'switch.off': {attrs: []}});
        }
        if (componentTypes.has('input')) {
            types.push({'input.toggle': {attrs: []}});
        }
        if (componentTypes.has('bthomedevice')) {
            types.push({
                'bthomedevice.sensor_update': {
                    attrs: [
                        {
                            name: 'sensors',
                            type: 'object',
                            desc: 'Updated BTHome sensor statuses'
                        }
                    ]
                }
            });
        }
        return this.#success(request, {
            result: {
                types,
                offset: 0,
                total: types.length
            }
        });
    }

    #createWebhook(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (
            typeof params.cid !== 'number' ||
            typeof params.event !== 'string' ||
            !Array.isArray(params.urls)
        ) {
            throw new Error('cid, event, and urls are required');
        }
        const id = this.#nextWebhookId++;
        this.#webhooks.set(id, {...clone(params), id});
        return this.#success(request, {result: {id}});
    }

    #updateWebhook(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#updateStored(this.#webhooks, request.params ?? {});
        return this.#success(request, {result: {}});
    }

    #deleteWebhook(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#deleteStored(this.#webhooks, request.params ?? {});
        return this.#success(request, {result: {}});
    }

    #deleteAllWebhooks(request: SimulatorRpcRequest): SimulatorRpcResult {
        this.#webhooks.clear();
        return this.#success(request, {result: {}});
    }

    #updateStored(store: Map<number, JsonObject>, params: JsonObject): void {
        if (typeof params.id !== 'number') throw new Error('id is required');
        const current = store.get(params.id);
        if (!current) throw new Error(`unknown id: ${params.id}`);
        mergeObject(current, params);
    }

    #deleteStored(store: Map<number, JsonObject>, params: JsonObject): void {
        if (typeof params.id !== 'number') throw new Error('id is required');
        if (!store.delete(params.id))
            throw new Error(`unknown id: ${params.id}`);
    }

    #getComponents(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const offset = params.offset ?? 0;
        if (!Number.isSafeInteger(offset) || (offset as number) < 0) {
            throw new Error('offset must be a non-negative integer');
        }
        const components = this.#components();
        return this.#success(request, {
            result: {
                components: components.slice(
                    offset as number,
                    (offset as number) + COMPONENT_PAGE_SIZE
                ),
                cfg_rev: this.#configRevision(),
                offset,
                total: components.length
            }
        });
    }

    #getStatus(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        if (typeof params.id === 'number' && !this.#profile.status[key]) {
            throw idNotFound(params.id);
        }
        return this.#success(request, {
            result: clone(this.#requireStatus(key))
        });
    }

    #getConfig(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        if (typeof params.id === 'number' && !this.#profile.config[key]) {
            throw idNotFound(params.id);
        }
        return this.#success(request, {
            result: clone(this.#requireConfig(key))
        });
    }

    // Serve on-device meter history the way real firmware does: 1-minute
    // records from the minute holding ts forward, cut at a byte size, with
    // next_record_ts pointing at the first record NOT returned (omitted once
    // caught up). A power-loss gap ends one data block and starts the next.
    // Each record's energy is derived from the meter's own stated power, so
    // the series is self-consistent; records are steady across the window (a
    // constant load), which keeps the drained total exact and hand-checkable.
    #getEnergyData(request: SimulatorRpcRequest): SimulatorRpcResult {
        const target = this.#recordTarget(request);
        const params = request.params ?? {};
        const ts = params.ts;
        if (typeof ts !== 'number') {
            throw new Error("Missing or bad argument 'ts'!");
        }
        if (typeof params.end_ts === 'number' && params.end_ts < ts) {
            throw new Error("Missing or bad argument 'end_ts'!");
        }
        this.#requireRecordComponent(target);
        const period = EM_DATA_PERIOD_SECONDS;
        return this.#success(request, {
            result: this.#recordResult({
                component: target.component,
                ts,
                params,
                period,
                // Firmware steps from ts itself, so end_ts cuts by ts's offset in its minute.
                lastOffset: ts - Math.floor(ts / period) * period,
                budget: EM_DATA_ANSWER_MAX_BYTES,
                keys: recordKeys(target.namespace),
                row: this.#recordRow(target.namespace, target.id)
            })
        });
    }

    // The held 1-minute intervals from ts, oldest first; a gap splits them.
    // The block holding ts starts at ts itself and counts only the whole
    // minutes left after it. The docs chunk a too-large answer; the caller
    // asks again from the end of the last block.
    // shortcut: chunk size reuses the measured GetData byte budget, as no meter with that many gaps was measured; re-measure on one.
    #getRecords(request: SimulatorRpcRequest): SimulatorRpcResult {
        const target = this.#recordTarget(request);
        this.#requireRecordComponent(target);
        const ts =
            typeof request.params?.ts === 'number' ? request.params.ts : 0;
        const period = EM_DATA_PERIOD_SECONDS;
        const blocks = this.#heldSpans(target.component)
            .filter((span) => span.to >= ts)
            .map((span) => {
                const from = Math.max(span.from, ts);
                return {
                    ts: from,
                    period,
                    records: Math.floor((span.to - from) / period)
                };
            });
        // Firmware prints GetRecords as compact JSON (devSimulationRealMeter.spec.ts), so stringify length is its byte size.
        let size = JSON.stringify({data_blocks: []}).length;
        const sent = blocks.filter((block, i) => {
            size += JSON.stringify(block).length + (i > 0 ? 1 : 0);
            return i === 0 || size <= EM_DATA_ANSWER_MAX_BYTES;
        });
        return this.#success(request, {result: {data_blocks: sent}});
    }

    // Net active energy (import minus export, Wh) per period. A period is
    // served only when the meter holds every minute of it.
    #getNetEnergies(request: SimulatorRpcRequest): SimulatorRpcResult {
        const target = this.#recordTarget(request);
        const params = request.params ?? {};
        const {period, ts} = params;
        if (typeof ts !== 'number') {
            throw new Error("Missing or bad argument 'ts'!");
        }
        if (
            typeof period !== 'number' ||
            !NET_ENERGY_PERIODS.includes(period)
        ) {
            throw new Error(
                "Invalid argument 'period': 'period' not in allowed values: '300', '900', '1800', '3600'"
            );
        }
        if (ts % period !== 0) {
            throw new Error(
                "Invalid argument 'ts': doesn't align with the selected 'period' granularity!"
            );
        }
        if (typeof params.end_ts === 'number' && params.end_ts <= ts) {
            throw new Error("Missing or bad argument 'end_ts'!");
        }
        this.#requireRecordComponent(target);
        const {namespace, id} = target;
        const keys = recordKeys(namespace);
        const record = this.#recordRow(namespace, id);
        const prefixes =
            namespace === 'emdata'
                ? EM_PHASES.map((phase) => `${phase}_`)
                : [''];
        const minutes = period / EM_DATA_PERIOD_SECONDS;
        const row = prefixes.map((prefix) =>
            round(
                minutes *
                    (record[keys.indexOf(`${prefix}total_act_energy`)] -
                        record[keys.indexOf(`${prefix}total_act_ret_energy`)]),
                4
            )
        );
        return this.#success(request, {
            result: this.#recordResult({
                component: target.component,
                ts,
                params,
                period,
                // A period is served when its last minute starts by end_ts.
                lastOffset: period - EM_DATA_PERIOD_SECONDS,
                budget: NET_ENERGY_ANSWER_MAX_BYTES,
                keys: prefixes.map((prefix) => `${prefix}net_act_energy`),
                row
            })
        });
    }

    // Wipes the component's saved records and zeroes its counters.
    #deleteAllData(request: SimulatorRpcRequest): SimulatorRpcResult {
        const target = this.#recordTarget(request);
        this.#requireRecordComponent(target);
        const period = EM_DATA_PERIOD_SECONDS;
        this.#recordsFromTs.set(
            target.component,
            Math.floor(this.#nowMs() / 1000 / period) * period
        );
        return this.#resetCounters(request);
    }

    // Zeroes the component's energy totals; saved records stay.
    #resetCounters(request: SimulatorRpcRequest): SimulatorRpcResult {
        const target = this.#recordTarget(request);
        const status = this.#requireRecordComponent(target);
        const delta: JsonObject = {};
        for (const [field, value] of Object.entries(status)) {
            if (field !== 'id' && typeof value === 'number') delta[field] = 0;
        }
        mergeObject(status, delta);
        // Firmware reports the counters it saved as a status change.
        return this.#success(request, {
            result: null,
            notifications: [
                this.#statusNotification({[target.component]: delta})
            ]
        });
    }

    // Firmware checks the arguments first and the id's component last.
    #recordTarget(request: SimulatorRpcRequest): {
        namespace: string;
        id: number;
        component: string;
    } {
        const namespace = namespaceFromMethod(request.method);
        if (namespace !== 'emdata' && namespace !== 'em1data') {
            throw new Error(`unsupported operation: ${request.method}`);
        }
        const id = request.params?.id;
        if (typeof id !== 'number') {
            throw new Error("Missing or bad argument 'id'!");
        }
        return {namespace, id, component: `${namespace}:${id}`};
    }

    #requireRecordComponent(target: {id: number; component: string}) {
        const status = this.#profile.status[target.component];
        if (!status) throw idNotFound(target.id);
        return status;
    }

    // The minutes a data component holds, as [from, to) spans, oldest first.
    #heldSpans(
        component: string,
        nowMs = this.#nowMs()
    ): Array<{from: number; to: number}> {
        const period = EM_DATA_PERIOD_SECONDS;
        // The current minute is still filling, so the newest record ends here.
        const to = Math.floor(nowMs / 1000 / period) * period;
        const from = Math.max(
            Math.ceil((to - this.#energyHistorySeconds) / period) * period,
            this.#recordsFromTs.get(component) ?? Number.NEGATIVE_INFINITY
        );
        let spans = [{from, to}].filter((span) => span.from < span.to);
        for (const gap of this.#recordGaps) {
            // A minute the outage touched holds no record.
            const gapFrom = Math.floor(gap.fromTs / period) * period;
            const gapTo = Math.ceil(gap.toTs / period) * period;
            spans = spans
                .flatMap((span) => [
                    {from: span.from, to: Math.min(span.to, gapFrom)},
                    {from: Math.max(span.from, gapTo), to: span.to}
                ])
                .filter((span) => span.from < span.to);
        }
        return spans;
    }

    // GetData-shaped answer for params ts/end_ts/add_keys: keys unless
    // add_keys is false, one data block per held span, the same row in every
    // slot. Slots run from the one holding ts while slot + lastOffset <=
    // end_ts, and stop when the next row would pass budget bytes.
    #recordResult(input: {
        component: string;
        ts: number;
        params: JsonObject;
        period: number;
        lastOffset: number;
        budget: number;
        keys: string[];
        row: number[];
    }): JsonObject {
        const {params, period: step} = input;
        const lastAllowed =
            typeof params.end_ts === 'number'
                ? Math.floor((params.end_ts - input.lastOffset) / step) * step
                : Number.POSITIVE_INFINITY;
        const result: JsonObject = {};
        if (params.add_keys !== false) result.keys = input.keys;
        const rowCost = firmwareRowBytes(input.row, input.keys, step);
        let used = emDataAnswerBytes(
            {
                keys: params.add_keys !== false ? input.keys : undefined,
                data: []
            },
            input.keys
        );
        const blocks: Array<{ts: number; period: number; values: number[][]}> =
            [];
        const startSlot = Math.floor(input.ts / step) * step;
        for (const span of this.#heldSpans(input.component)) {
            const first =
                Math.ceil(Math.max(span.from, startSlot) / step) * step;
            const last = Math.min(
                Math.floor((span.to - step) / step) * step,
                lastAllowed
            );
            if (first > last) continue;
            const header =
                (blocks.length > 0 ? 1 : 0) +
                firmwareBlockHeaderBytes(first, step);
            // n rows cost n * rowCost plus n - 1 commas.
            const room = Math.floor(
                (input.budget - used - header + 1) / (rowCost + 1)
            );
            const count = Math.min((last - first) / step + 1, room);
            if (count <= 0) {
                result.next_record_ts = first;
                break;
            }
            blocks.push({
                ts: first,
                period: step,
                values: Array.from({length: count}, () => [...input.row])
            });
            used += header + count * (rowCost + 1) - 1;
            if (first + (count - 1) * step < last) {
                result.next_record_ts = first + count * step;
                break;
            }
        }
        result.data = blocks;
        return result;
    }

    // One record of a meter channel, values in its GetData key order.
    #recordRow(namespace: string, id: number): number[] {
        const statusKey = namespace === 'emdata' ? `em:${id}` : `em1:${id}`;
        const meter = this.#requireStatus(statusKey);
        const baseline = this.#telemetryBaseline[statusKey] ?? {};
        return recordKeys(namespace).map((key) =>
            namespace === 'emdata'
                ? this.#triphaseEnergyValue(key, meter, baseline, id)
                : this.#monoEnergyValue(key, meter, baseline, id)
        );
    }

    // Active energy in one 1-minute record from the meter's stated power (Wh).
    #recordEnergyWh(power: number): number {
        return round((Math.abs(power) * EM_DATA_PERIOD_SECONDS) / 3600, 3);
    }

    #triphaseEnergyValue(
        key: string,
        meter: JsonObject,
        baseline: JsonObject,
        id: number
    ): number {
        if (key.startsWith('n_')) {
            return numberOr(meter.n_current, 0);
        }
        const phase = key[0];
        const field = key.slice(2);
        const power = numberOr(meter[`${phase}_act_power`], 0);
        const voltage = numberOr(meter[`${phase}_voltage`], NOMINAL_VOLTAGE_V);
        const current = numberOr(meter[`${phase}_current`], 0);
        return this.#emFieldValue({
            field,
            power,
            voltage,
            current,
            powerFactor: recordPowerFactor(baseline[`${phase}_pf`]),
            leading: isLeadingChannel(id + EM_PHASES.indexOf(phase as 'a'))
        });
    }

    #monoEnergyValue(
        key: string,
        meter: JsonObject,
        baseline: JsonObject,
        id: number
    ): number {
        const power = numberOr(meter.act_power, 0);
        const voltage = numberOr(meter.voltage, NOMINAL_VOLTAGE_V);
        const current = numberOr(meter.current, 0);
        return this.#emFieldValue({
            field: key,
            power,
            voltage,
            current,
            powerFactor: recordPowerFactor(baseline.pf),
            leading: isLeadingChannel(id)
        });
    }

    // Shared per-field derivation for both meter shapes. Energy splits by sign:
    // consumed power fills *_act_energy, exported power fills *_act_ret_energy —
    // exactly how the report tells consumption from feed-in. Reactive energy
    // and apparent power follow the configured power factor (S = P / pf).
    #emFieldValue(input: {
        field: string;
        power: number;
        voltage: number;
        current: number;
        powerFactor: number;
        leading: boolean;
    }): number {
        const {field, power, voltage, current, powerFactor, leading} = input;
        const energyWh = this.#recordEnergyWh(power);
        const importing = power >= 0;
        const reactiveVarh = round(
            energyWh * Math.tan(Math.acos(powerFactor)),
            3
        );
        switch (field) {
            case 'total_act_energy':
            case 'fund_act_energy':
                return importing ? energyWh : 0;
            case 'total_act_ret_energy':
            case 'fund_act_ret_energy':
                return importing ? 0 : energyWh;
            case 'lag_react_energy':
                return leading ? 0 : reactiveVarh;
            case 'lead_react_energy':
                return leading ? reactiveVarh : 0;
            case 'max_act_power':
            case 'min_act_power':
                return round(power);
            case 'max_aprt_power':
            case 'min_aprt_power':
                return round(Math.abs(power) / powerFactor);
            case 'max_voltage':
                return round(voltage + 0.3, 1);
            case 'min_voltage':
                return round(voltage - 0.3, 1);
            case 'avg_voltage':
                return round(voltage, 1);
            case 'max_current':
                return round(current + 0.1, 3);
            case 'min_current':
                return round(Math.max(0, current - 0.1), 3);
            case 'avg_current':
                return round(current, 3);
            default:
                return 0;
        }
    }

    #setConfig(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (!isObject(params.config))
            throw new Error('config must be an object');
        const key = componentKey(request.method, params);
        mergeObject(this.#requireConfig(key), params.config);
        const cfgRev = this.#incrementConfigRevision();
        const ts = this.#nowMs() / 1000;
        // Firmware announces the change, and Fleet re-reads the component on it.
        return this.#success(request, {
            result: {restart_required: false},
            notifications: [
                this.#statusNotification({sys: {cfg_rev: cfgRev}}),
                {
                    method: 'NotifyEvent',
                    src: this.shellyID,
                    params: {
                        ts,
                        events: [
                            {
                                component: key,
                                event: 'config_changed',
                                restart_required: false,
                                ts,
                                cfg_rev: cfgRev
                            }
                        ]
                    }
                }
            ]
        });
    }

    // Firmware reports the configured device name here, so a rename shows up.
    #deviceInfo(): JsonObject {
        const info = clone(this.#profile.info);
        const sys = this.#profile.config.sys;
        const device = sys && isObject(sys.device) ? sys.device : undefined;
        if (typeof device?.name === 'string') info.name = device.name;
        return info;
    }

    #setState(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        const wasOn = Boolean(status.output);
        const delta = this.#stateDelta(params);
        mergeObject(status, delta);
        return this.#success(request, {
            result: {was_on: wasOn},
            notifications: [this.#statusNotification({[key]: delta})]
        });
    }

    #triggerButton(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        // A virtual button holds no persistent state, so it lives only in
        // config; requiring it keeps Trigger on an unknown id an error.
        this.#requireConfig(key);
        return this.#success(request, {result: {}});
    }

    #toggle(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        if (typeof status.output !== 'boolean') {
            throw new Error(`${key} has no output state`);
        }
        const output = !status.output;
        status.output = output;
        return this.#success(request, {
            result: {output},
            notifications: [this.#statusNotification({[key]: {output}})]
        });
    }

    #moveCover(
        request: SimulatorRpcRequest,
        position: 0 | 100
    ): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        const delta = {
            state: position === 100 ? 'open' : 'closed',
            current_pos: position,
            apower: 0
        };
        mergeObject(status, delta);
        return this.#success(request, {
            result: {},
            notifications: [this.#statusNotification({[key]: delta})]
        });
    }

    #stopCover(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        const delta = {state: 'stopped', apower: 0};
        mergeObject(status, delta);
        return this.#success(request, {
            result: {},
            notifications: [this.#statusNotification({[key]: delta})]
        });
    }

    #goToCoverPosition(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        const delta: JsonObject = {state: 'stopped', apower: 0};
        if (typeof params.pos === 'number') {
            if (params.pos < 0 || params.pos > 100)
                throw new Error('pos must be between 0 and 100');
            delta.current_pos = params.pos;
            delta.state =
                params.pos === 100
                    ? 'open'
                    : params.pos === 0
                      ? 'closed'
                      : 'stopped';
        }
        if (typeof params.slat_pos === 'number') {
            if (params.slat_pos < 0 || params.slat_pos > 100)
                throw new Error('slat_pos must be between 0 and 100');
            delta.slat_pos = params.slat_pos;
        }
        if (!('current_pos' in delta) && !('slat_pos' in delta)) {
            throw new Error('pos or slat_pos is required');
        }
        mergeObject(status, delta);
        return this.#success(request, {
            result: {},
            notifications: [this.#statusNotification({[key]: delta})]
        });
    }

    #muteAlarm(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        const key = componentKey(request.method, params);
        const status = this.#requireStatus(key);
        const delta = {mute: true};
        mergeObject(status, delta);
        return this.#success(request, {
            result: null,
            notifications: [this.#statusNotification({[key]: delta})]
        });
    }

    #callBluTrv(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (
            typeof params.id !== 'number' ||
            typeof params.method !== 'string'
        ) {
            throw new Error('id and method are required');
        }
        const key = `blutrv:${params.id}`;
        const status = this.#requireStatus(key);
        const remoteParams = isObject(params.params) ? params.params : {};
        const config = isObject(remoteParams.config) ? remoteParams.config : {};
        const delta: JsonObject = {};
        if (typeof config.target_C === 'number')
            delta.target_C = config.target_C;
        if (typeof remoteParams.target_C === 'number') {
            delta.target_C = remoteParams.target_C;
        }
        if (params.method.endsWith('SetBoost')) delta.boost = true;
        if (params.method.endsWith('ClearBoost')) delta.boost = false;
        if (Object.keys(delta).length > 0) mergeObject(status, delta);
        return this.#success(request, {
            result: {},
            notifications:
                Object.keys(delta).length > 0
                    ? [this.#statusNotification({[key]: delta})]
                    : []
        });
    }

    #checkBluTrvUpdates(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (typeof params.id !== 'number') throw new Error('id is required');
        this.#requireStatus(`blutrv:${params.id}`);
        return this.#success(request, {result: {}});
    }

    #updateBluTrvFirmware(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (typeof params.id !== 'number') throw new Error('id is required');
        this.#requireStatus(`blutrv:${params.id}`);
        return this.#success(request, {result: null});
    }

    #deleteBluTrv(request: SimulatorRpcRequest): SimulatorRpcResult {
        const params = request.params ?? {};
        if (typeof params.id !== 'number') throw new Error('id is required');
        this.#requireStatus(`blutrv:${params.id}`);
        return this.#success(request, {result: null});
    }

    #stateDelta(params: JsonObject): JsonObject {
        const delta: JsonObject = {};
        if (typeof params.on === 'boolean') delta.output = params.on;
        if (typeof params.output === 'boolean') delta.output = params.output;
        for (const field of SET_STATE_FIELDS) {
            if (field in params) delta[field] = clone(params[field]);
        }
        if (Object.keys(delta).length === 0)
            throw new Error('state value is required');
        return delta;
    }

    #requireStatus(key: string): JsonObject {
        const status = this.#profile.status[key];
        if (!status) throw new Error(`unknown status component: ${key}`);
        return status;
    }

    #requireConfig(key: string): JsonObject {
        const config = this.#profile.config[key];
        if (!config) throw new Error(`unknown config component: ${key}`);
        return config;
    }

    #components(): SimulatorComponent[] {
        const keys = new Set([
            ...Object.keys(this.#profile.config),
            ...Object.keys(this.#profile.status)
        ]);
        return [...keys].sort().map((key) => ({
            key,
            config: clone(this.#profile.config[key] ?? {}),
            status: clone(this.#profile.status[key] ?? {})
        }));
    }

    #stampBluetoothStatus(nowMs: number): void {
        for (const [key, config] of Object.entries(this.#profile.config)) {
            if (key.startsWith('bthomedevice:') || key.startsWith('blutrv:')) {
                this.#addBluetoothStatus({}, key, config, nowMs);
                this.#bluHeartbeatAt.set(key, nowMs);
            }
        }
    }

    #addBluetoothStatus(
        params: JsonObject,
        identityKey: string,
        identityConfig: JsonObject,
        nowMs: number
    ): void {
        const address = identityConfig.addr;
        const timestamp = Math.trunc(nowMs / 1000);
        for (const [key, config] of Object.entries(this.#profile.config)) {
            if (
                key !== identityKey &&
                (!key.startsWith('bthomesensor:') ||
                    typeof address !== 'string' ||
                    config.addr !== address)
            ) {
                continue;
            }
            const status = this.#profile.status[key];
            if (!status) continue;
            status.last_updated_ts = timestamp;
            if (key === identityKey && typeof status.packet_id === 'number') {
                status.packet_id += 1;
            }
            params[key] = clone(status);
        }
    }

    #bthomeEventSensors(address: unknown, timestamp: number): JsonObject {
        if (typeof address !== 'string') return {};
        const grouped = new Map<
            string,
            Array<{index: number; reading: JsonObject}>
        >();
        for (const [key, config] of Object.entries(this.#profile.config)) {
            if (!key.startsWith('bthomesensor:') || config.addr !== address) {
                continue;
            }
            const objectId = config.obj_id;
            const sensorId = config.id;
            const status = this.#profile.status[key];
            if (
                typeof objectId !== 'number' ||
                typeof sensorId !== 'number' ||
                !status ||
                status.value === undefined
            ) {
                continue;
            }
            status.value = this.#nextBTHomeValue(
                objectId,
                status.value,
                this.#telemetryBaseline[key]?.value,
                timestamp,
                sensorId
            );
            status.last_updated_ts = timestamp;
            const objectKey = String(objectId);
            const readings = grouped.get(objectKey) ?? [];
            readings.push({
                index: typeof config.idx === 'number' ? config.idx : 0,
                reading: {
                    id: sensorId,
                    value: clone(status.value),
                    last_updated_ts: timestamp
                }
            });
            grouped.set(objectKey, readings);
        }
        return Object.fromEntries(
            [...grouped].map(([objectId, readings]) => [
                objectId,
                readings
                    .sort((left, right) => left.index - right.index)
                    .map(({reading}) => reading)
            ])
        );
    }

    #nextBTHomeValue(
        objectId: number,
        value: unknown,
        baseline: unknown,
        timestamp: number,
        sensorId: number
    ): unknown {
        const info = bthomeObjectInfos[objectId];
        // Soil does not oscillate around a baseline, it wets when a zone
        // waters and dries for the rest of the day. A sine here would never
        // cross the skip threshold in a meaningful direction, so the Water
        // page could never answer "was this watering needed".
        if (info?.type === 'sensor' && info.name === 'moisture') {
            return soilMoisturePct({
                ts: timestamp,
                zone: Math.abs(sensorId) % 6
            });
        }
        if (info?.type === 'sensor' && info.name === 'precipitation') {
            return oasisPrecipitationMm({ts: timestamp});
        }
        if (info?.type === 'sensor' && typeof baseline === 'number') {
            const amplitudes: Readonly<Record<string, number>> = {
                temperature: 1.2,
                humidity: 4,
                pressure: 3,
                illuminance: 150,
                distance: 0.15,
                rotation: 12,
                voltage: 0.05
            };
            const amplitude = amplitudes[info.name];
            if (amplitude === undefined) return value;
            const next =
                baseline + Math.sin(timestamp / 300 + objectId) * amplitude;
            return Number(next.toFixed(info.name === 'illuminance' ? 0 : 2));
        }
        if (info?.type !== 'binary_sensor') return value;
        if (typeof value === 'boolean') return !value;
        if (value === 0) return 1;
        if (value === 1) return 0;
        return value;
    }

    #bluNotificationDue(
        lastSentAt: Map<string, number>,
        identityKey: string,
        config: JsonObject,
        nowMs: number,
        maximumCadenceSec?: number
    ): boolean {
        const documentedCadenceSec = bluHeartbeatFloorSec(
            bluetoothModel(identityKey, config) ?? ''
        );
        const cadenceSec =
            maximumCadenceSec === undefined
                ? documentedCadenceSec
                : Math.min(
                      documentedCadenceSec ?? maximumCadenceSec,
                      maximumCadenceSec
                  );
        let lastAt = lastSentAt.get(identityKey);
        if (lastAt === undefined && cadenceSec !== null && !this.#bluBunched) {
            // Real children advertise on their own clocks; start each at its own place in the cadence.
            lastAt = nowMs - this.#bluCadencePhaseMs(identityKey, cadenceSec);
            lastSentAt.set(identityKey, lastAt);
        }
        if (
            lastAt !== undefined &&
            (cadenceSec === null || nowMs - lastAt < cadenceSec * 1000)
        ) {
            return false;
        }
        lastSentAt.set(identityKey, nowMs);
        return true;
    }

    #bluCadencePhaseMs(identityKey: string, cadenceSec: number): number {
        const sample = createHash('sha256')
            .update(`${this.shellyID}\0${identityKey}`)
            .digest()
            .readUInt32BE(0);
        return sample % (cadenceSec * 1000);
    }

    #configRevision(): number {
        const cfgRev = this.#profile.status.sys?.cfg_rev;
        return typeof cfgRev === 'number' ? cfgRev : 0;
    }

    #incrementConfigRevision(): number {
        const cfgRev = this.#configRevision() + 1;
        const sysStatus = this.#requireStatus('sys');
        sysStatus.cfg_rev = cfgRev;
        return cfgRev;
    }

    #statusNotification(params: JsonObject): SimulatorNotification {
        return {method: 'NotifyStatus', src: this.shellyID, params};
    }

    #success(
        request: SimulatorRpcRequest,
        outcome: {result: unknown; notifications?: SimulatorNotification[]}
    ): SimulatorRpcResult {
        return {
            response: responseFor({
                deviceID: this.shellyID,
                request,
                result: outcome.result
            }),
            notifications: outcome.notifications ?? []
        };
    }

    #error(
        request: SimulatorRpcRequest,
        error: {code: number; message: string}
    ): SimulatorRpcResult {
        return {
            response: errorFor({
                deviceID: this.shellyID,
                request,
                code: error.code,
                message: error.message
            }),
            notifications: []
        };
    }
}
