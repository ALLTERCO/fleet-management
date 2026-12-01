// Routes one (component, field, value) tuple to the em-stats queue; pure, deps passed in

import {
    classify,
    classifyFromOverride,
    componentUsesDomainDetection,
    keepsLiveHistory,
    pickConfigClassifier
} from './energyClassifier';

import type {LifetimeRows} from '@modules/devices/public/types/devices.ingress.types';
import type {
    ComponentConfigResolver,
    ComponentSignalResolver,
    EnergyRowInput,
    ResolvedRowObserver
} from '../../public/types/energy.capture.types';
import type {ClassifierMode, ParitySink} from '../types/energyCapture.types';
import type {
    ClassificationResult,
    ClassifyInput
} from '../types/energyClassifier.types';
import type {EmStatsQueue} from './emStatsQueue';
import type {EnergyClassifierCache} from './energyClassifierCache';
import type {EnergyOverrideCache} from './energyOverrideCache';

export type {
    ComponentConfigResolver,
    ComponentSignalResolver,
    EnergyRowInput,
    ResolvedRowObserver
} from '../../public/types/energy.capture.types';

interface ResolvedRow {
    tag: string;
    domain: string;
    phase: string;
    channel: number;
    isDelta: boolean;
    scale: number;
}

interface CaptureDeps {
    queue: EmStatsQueue;
    lifetimeQueue: LifetimeRows;
    legacyResolve: (input: EnergyRowInput) => ResolvedRow | null;
    parity: ParitySink;
    classifierCache: EnergyClassifierCache;
    componentConfigResolver: ComponentConfigResolver;
    // Freq/voltage for AC/DC detection; absent, components use their registry default domain
    componentSignalResolver?: ComponentSignalResolver;
    acMinVoltage?: number;
    // Optional per-row observability hook (domain counters + DC trace).
    onRowResolved?: ResolvedRowObserver;
    // Operator overrides (tier 1), applied on the classifier path only
    overrideCache: EnergyOverrideCache;
}

// One capture invocation: row, mode and deps, keeping strategy signatures at one arg
interface CaptureCall {
    input: EnergyRowInput;
    mode: ClassifierMode;
    deps: CaptureDeps;
}

const CAPTURE_STRATEGIES: Readonly<
    Record<'v1' | 'v2', (call: CaptureCall) => void>
> = {
    v1: captureLegacy,
    v2: captureV2
};

export function captureEnergyRow(
    input: EnergyRowInput,
    mode: ClassifierMode,
    deps: CaptureDeps
): void {
    CAPTURE_STRATEGIES[mode.version]({input, mode, deps});
}

function captureV2(call: CaptureCall): void {
    const resolved = resolveViaClassifier(call.input, call.deps);
    if (resolved) {
        emitIfValuePresent({resolved, input: call.input}, call.deps);
    }
}

function captureLegacy(call: CaptureCall): void {
    const legacy = call.deps.legacyResolve(call.input);
    if (legacy) {
        emitIfValuePresent({resolved: legacy, input: call.input}, call.deps);
    }
    if (call.mode.parallelWrite) {
        const v2 = resolveViaClassifier(call.input, call.deps);
        recordParity({legacy, v2}, call.deps.parity);
    }
}

// Comparison pair for recordParity, keeping which side is which
interface ParityCompare {
    legacy: ResolvedRow | null;
    v2: ResolvedRow | null;
}

// Stats row and lifetime cumulative always emit together so the counter never drifts
interface ResolvedInput {
    resolved: ResolvedRow;
    input: EnergyRowInput;
}

interface EmitContext extends ResolvedInput {
    value: number;
}

function emitIfValuePresent(ri: ResolvedInput, deps: CaptureDeps): void {
    if (
        !keepsLiveHistory({
            componentKey: ri.input.componentKey,
            tag: ri.resolved.tag
        })
    ) {
        return;
    }
    const value = computeStoredValue(ri.resolved, ri.input);
    if (value === null) return;
    const ctx: EmitContext = {...ri, value};
    enqueueStatsRow(ctx, deps.queue);
    recordCumulativeIfDelta(ctx, deps.lifetimeQueue);
    deps.onRowResolved?.({
        shellyId: ri.input.shellyId,
        componentKey: ri.input.componentKey,
        tag: ri.resolved.tag,
        domain: ri.resolved.domain
    });
}

function resolveViaClassifier(
    input: EnergyRowInput,
    deps: CaptureDeps
): ResolvedRow | null {
    const tier1 = resolveOperatorOverride(input, deps);
    if (tier1) return toResolvedRow(tier1, input.componentKey);

    const tier2 = classify(buildClassifyInput(input, deps));
    if (tier2) return toResolvedRow(tier2, input.componentKey);

    const fallthrough = resolveConfigDependent(input, deps);
    if (fallthrough) return toResolvedRow(fallthrough, input.componentKey);
    return null;
}

// Only read-derived-domain metering components need freq/voltage; others skip the lookup
function buildClassifyInput(
    input: EnergyRowInput,
    deps: CaptureDeps
): ClassifyInput {
    const base = {
        componentKey: input.componentKey,
        fieldName: input.fieldName
    };
    if (
        !componentUsesDomainDetection(input.componentKey) ||
        !deps.componentSignalResolver
    ) {
        return base;
    }
    return {
        ...base,
        signals:
            deps.componentSignalResolver(input.shellyId, input.componentKey) ??
            undefined,
        acMinVoltage: deps.acMinVoltage
    };
}

// Pure cache read; a declared operator override bypasses every other tier
function resolveOperatorOverride(
    input: EnergyRowInput,
    deps: CaptureDeps
): ClassificationResult | null {
    const override = deps.overrideCache.get(input.deviceId, input.componentKey);
    if (!override) return null;
    return classifyFromOverride(override, input.fieldName);
}

function resolveConfigDependent(
    input: EnergyRowInput,
    deps: CaptureDeps
): ClassificationResult | null {
    if (!input.shellyId) return null;
    const classifierFn = pickConfigClassifier(
        input.componentKey,
        input.fieldName
    );
    if (!classifierFn) return null;
    return resolveFromCacheOrConfig({input, classifierFn}, deps);
}

// Row plus its picked classifier for tier 3/4, keeping the cache-or-config step at 2 args
interface ConfigResolveTask {
    input: EnergyRowInput;
    classifierFn: (cfg: unknown) => ClassificationResult | null;
}

function resolveFromCacheOrConfig(
    task: ConfigResolveTask,
    deps: CaptureDeps
): ClassificationResult | null {
    const {input, classifierFn} = task;
    const cached = deps.classifierCache.get(input.shellyId, input.componentKey);
    if (cached !== undefined) return cached;
    const cfg = deps.componentConfigResolver(
        input.shellyId,
        input.componentKey
    );
    if (!cfg) return null;
    const result = classifierFn(cfg);
    deps.classifierCache.set(input.shellyId, input.componentKey, result);
    return result;
}

function toResolvedRow(
    r: ClassificationResult,
    componentKey: string
): ResolvedRow {
    return {
        tag: r.tag,
        domain: r.domain,
        phase: r.phase,
        isDelta: r.isDelta,
        // Only tier 1 sets r.channel; other tiers leave it undefined so parse componentKey
        channel: r.channel ?? parseChannel(componentKey),
        scale: r.scale
    };
}

function parseChannel(componentKey: string): number {
    const colon = componentKey.indexOf(':');
    if (colon === -1) return 0;
    return Number.parseInt(componentKey.slice(colon + 1), 10) || 0;
}

// Side-effect — pushes one row into the em-stats queue.
function enqueueStatsRow(ctx: EmitContext, queue: EmStatsQueue): void {
    queue.enqueue({
        deviceId: ctx.input.deviceId,
        organizationId: ctx.input.organizationId,
        tag: ctx.resolved.tag,
        domain: ctx.resolved.domain,
        phase: ctx.resolved.phase,
        channel: ctx.resolved.channel,
        ts: Math.trunc(ctx.input.ts),
        value: ctx.value,
        isDelta: ctx.resolved.isDelta
    });
}

// For delta rows, pushes the absolute cumulative reading to the lifetime queue in lockstep
function recordCumulativeIfDelta(ctx: EmitContext, queue: LifetimeRows): void {
    if (!ctx.resolved.isDelta) return;
    queue.enqueue({
        deviceId: ctx.input.deviceId,
        organizationId: ctx.input.organizationId,
        channel: ctx.resolved.channel,
        tag: ctx.resolved.tag,
        cumulativeWh: scaleValue(ctx.input.value, ctx.resolved.scale),
        domain: ctx.resolved.domain,
        ts: Math.trunc(ctx.input.ts)
    });
}

function computeStoredValue(
    resolved: ResolvedRow,
    input: EnergyRowInput
): number | null {
    const scaledCurrent = scaleValue(input.value, resolved.scale);
    if (!resolved.isDelta) return scaledCurrent;
    if (typeof input.lastValue !== 'number') return null;
    const scaledLast = scaleValue(input.lastValue, resolved.scale);
    return positiveDelta(scaledCurrent, scaledLast);
}

function scaleValue(v: number, scale: number): number {
    return scale === 1 ? v : v * scale;
}

// Cumulative counters yield a row only when advancing; first reading and resets give none
export function positiveDelta(current: number, last: number): number | null {
    const delta = current - last;
    return delta > 0 ? delta : null;
}

function recordParity(compare: ParityCompare, sink: ParitySink): void {
    sink.record(parityOutcome(compare));
}

function parityOutcome(
    compare: ParityCompare
): 'both_null' | 'v2_only' | 'legacy_only' | 'match' | 'mismatch' {
    const {legacy, v2} = compare;
    if (legacy === null && v2 === null) return 'both_null';
    if (legacy === null) return 'v2_only';
    if (v2 === null) return 'legacy_only';
    return rowsEqual(legacy, v2) ? 'match' : 'mismatch';
}

function rowsEqual(a: ResolvedRow, b: ResolvedRow): boolean {
    return (
        a.tag === b.tag &&
        a.domain === b.domain &&
        a.phase === b.phase &&
        a.isDelta === b.isDelta &&
        a.channel === b.channel
    );
}
