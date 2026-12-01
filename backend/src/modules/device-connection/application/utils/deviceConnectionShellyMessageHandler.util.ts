import {
    findComponentEvent,
    type ResolvedEvent
} from '@platform/rpc/component/componentEvents';
import {isPlainObject} from '@platform/shared/utils/isPlainObject';

import type {StatusSourceDevice} from '@modules/devices/public/types/devices.batchCoalescer.types';
import type {RuntimeMessageDevice as HandledDevice} from '@modules/devices/public/types/devices.runtimeMessages.types';
import type {PathChange} from '@platform/rpc/types';
import type {EnergyRowInput} from '../../public/types/deviceConnection.energyCapture.types';
import type {t_intermid_1} from '../types/deviceConnectionShellyMessageHandlerServices.types';

export function unknownEventKey(component: unknown, eventName: string): string {
    const type = typeof component === 'string' ? component.split(':')[0] : '';
    return `${type}|${eventName}`;
}

// Component-class declarations first, then the device's live Webhook.ListAllSupported
export function resolveEvent(
    shelly: HandledDevice,
    component: unknown,
    eventName: string
): ResolvedEvent | undefined {
    return findComponentEvent({
        componentKey: component,
        eventName,
        deviceCatalog: shelly.eventCatalog
    });
}

// Events without attrs collapse to undefined so the emitter renders schema: null
export function toDeviceEventDescriptor(
    resolved: ResolvedEvent | undefined
):
    | {attrs: ReadonlyArray<{name: string; type: string; desc: string}>}
    | undefined {
    const attrs = resolved?.descriptor.attrs;
    if (!attrs || attrs.length === 0) return undefined;
    return {attrs};
}

// Redacts common secret keys and caps payload at 2 KB so hostile payloads can't bloat logs
const SECRET_KEY_RE = /secret|password|token|key/i;

const RAW_EVENT_MAX_CHARS = 2048;

export function safeStringifyRawEvent(raw: Record<string, unknown>): string {
    const json = JSON.stringify(raw, (key, value) =>
        SECRET_KEY_RE.test(key) && typeof value === 'string' ? '***' : value
    );
    return json.length > RAW_EVENT_MAX_CHARS
        ? `${json.slice(0, RAW_EVENT_MAX_CHARS)}…(truncated, ${json.length}B)`
        : json;
}

export function emptyStatusPushQueue(): t_intermid_1 {
    return {
        p_ts: [],
        p_id: [],
        p_field: [],
        p_field_group: [],
        p_value: [],
        p_prev_value: []
    };
}

export function mergeStatusSources(
    target: Map<number, StatusSourceDevice>,
    sources: Iterable<StatusSourceDevice>
): void {
    for (const source of sources) target.set(source.deviceListId, source);
}

export function previousValues(
    changes: readonly PathChange[]
): Map<string, unknown> {
    return new Map(changes.map((c) => [c.path, c.prev]));
}

// A field named by the diff takes its prev; an unnamed field keeps this message's value
export function previousValueOf(
    previous: ReadonlyMap<string, unknown>,
    field: string,
    value: number
): unknown {
    return previous.has(field) ? previous.get(field) : value;
}

// PM1 spells apparent power aprtpower, others aprt_power; accept both so it isn't dropped
export const EM_STATS_FIELD_RE =
    /^(switch|pm1|cover|em|em1|light|rgb|rgbw|cct|rgbcct):(\d+)\.(?:([abc])_)?(current|voltage|apower|act_power|aprt_power|aprtpower|pf|freq|total_act_power|total_aprt_power|total_current|n_current|aenergy\.total|ret_aenergy\.total)$/;

export const EM_STATS_TAG_MAP: Record<string, {tag: string; isDelta: boolean}> =
    {
        current: {tag: 'current', isDelta: false},
        voltage: {tag: 'voltage', isDelta: false},
        apower: {tag: 'power', isDelta: false},
        act_power: {tag: 'power', isDelta: false},
        aprt_power: {tag: 'apparent_power', isDelta: false},
        aprtpower: {tag: 'apparent_power', isDelta: false},
        pf: {tag: 'power_factor', isDelta: false},
        freq: {tag: 'frequency', isDelta: false},
        total_act_power: {tag: 'total_power', isDelta: false},
        total_aprt_power: {tag: 'total_apparent_power', isDelta: false},
        total_current: {tag: 'total_current', isDelta: false},
        n_current: {tag: 'neutral_current', isDelta: false},
        'aenergy.total': {tag: 'total_act_energy', isDelta: true},
        'ret_aenergy.total': {tag: 'total_act_ret_energy', isDelta: true}
    };

// emdata/em1data: a 1-minute meter record saved to flash

export function resolveDiscoveryRssi(event: any): number | undefined {
    if (typeof event?.rssi === 'number') return event.rssi;
    if (typeof event?.device?.rssi === 'number') return event.device.rssi;
    return undefined;
}

// Malformed zone readings must not become a presence state or object count.
export function dropMalformedZoneReadings(zone: unknown): void {
    if (!isPlainObject(zone)) return;
    const {value, num_objects: count} = zone;
    if (value !== undefined && value !== null && typeof value !== 'boolean') {
        delete zone.value;
    }
    if (
        count !== undefined &&
        count !== null &&
        !(
            typeof count === 'number' &&
            Number.isSafeInteger(count) &&
            count >= 0
        )
    ) {
        delete zone.num_objects;
    }
}

// Presence zone edges use the same kind as BTHome presence sensors.
const NATIVE_BINARY_LEAF: Record<string, {kind: string; leaf: string}> = {
    flood: {kind: 'flood', leaf: 'alarm'},
    smoke: {kind: 'smoke', leaf: 'alarm'},
    occupancy: {kind: 'occupancy', leaf: 'value'},
    presencezone: {kind: 'presence', leaf: 'value'}
};

export function classifyNativeBinary(
    field: string
): {kind: string; channel: number; componentLeaf?: string} | null {
    const m = /^([a-z]+):(\d+)(?:\.([a-zA-Z]+))?$/.exec(field);
    if (!m) return null;
    const def = NATIVE_BINARY_LEAF[m[1]];
    if (!def || (m[3] && def.leaf !== m[3])) return null;
    return {
        kind: def.kind,
        channel: Number(m[2]),
        ...(!m[3] ? {componentLeaf: def.leaf} : {})
    };
}

// Wire value is boolean; numeric 0/1 tolerated in case firmware pre-coerces, else skipped
export function toNativeBinaryState(value: unknown): number | null {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value === 0 || value === 1) return value;
    return null;
}

// Splits "switch:0.aenergy.total" → ("switch:0", "aenergy.total").
export function extractComponentKey(flatKey: string): string {
    const dot = flatKey.indexOf('.');
    return dot === -1 ? flatKey : flatKey.slice(0, dot);
}

export function extractFieldName(flatKey: string): string {
    const dot = flatKey.indexOf('.');
    return dot === -1 ? '' : flatKey.slice(dot + 1);
}

// scale=1 because storage was always in canonical units
export function legacyResolve(row: EnergyRowInput) {
    const flat = `${row.componentKey}.${row.fieldName}`;
    const m = EM_STATS_FIELD_RE.exec(flat);
    if (!m) return null;
    const mapping = EM_STATS_TAG_MAP[m[4]];
    if (!mapping) return null;
    return {
        tag: mapping.tag,
        domain: 'ac_mains',
        phase: m[3] || 'z',
        isDelta: mapping.isDelta,
        channel: Number.parseInt(m[2], 10),
        scale: 1
    };
}

/** ListMethods names the RPC, as a bad guess stalls the device queue; no list keeps the guess */
export function findGetConfigMethod(
    shelly: HandledDevice,
    type: string
): string | null {
    const guess = `${type}.GetConfig`;
    if (shelly.methods.length === 0) return guess;
    const wanted = guess.toLowerCase();
    return shelly.methods.find((name) => name.toLowerCase() === wanted) ?? null;
}

export function sleepTimestampMs(event: Record<string, unknown>): number {
    return typeof event.ts === 'number'
        ? Math.round(event.ts * 1000)
        : Date.now();
}

export function currentCfgRev(shelly: HandledDevice): number | undefined {
    const sys = shelly.config.sys as {cfg_rev?: unknown} | undefined;
    return typeof sys?.cfg_rev === 'number' ? sys.cfg_rev : undefined;
}

export function cfgRevJumped(
    prior: number | undefined,
    current: number
): boolean {
    return prior !== undefined && current > prior;
}
