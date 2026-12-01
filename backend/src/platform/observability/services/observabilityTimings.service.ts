import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {BoundedMap} from '../../shared/services/boundedMap';
import {getLogger} from '../../shared/services/logging/logger';
import {percentile} from '../utils/util/percentile';
import {pushRing} from '../utils/util/ringBuffer';
import {
    capSeriesSize,
    dropExpiredBefore,
    type TimestampedSample
} from '../utils/util/timeWindowSeries';
import {incrementLabeledCounter} from './counters';
import {observabilityMetricStore} from './ports/metricStore.slot';
import {getLevel} from './samplers';

import type {PrincipalType} from '../../rpc/principal';
import type {RpcMethodStats} from '../types/types';

// An entry is pushed when a method exceeds its rolling P95 + offset.
export interface SlowRpcEntry {
    method: string;
    ms: number;
    ts: number;
    sender?: string;
    senderType?: PrincipalType;
    organizationId?: string;
}

export interface RpcCompletion {
    method: string;
    ms: number;
    sender?: string;
    senderType?: PrincipalType;
    organizationId?: string;
    // Set only by Commander dispatch; feeds the displayed request mean.
    request?: boolean;
}

interface NamedSample {
    name: string;
    value: number;
    ts: number;
}

export interface SlowRpcQuery {
    windowSec: number;
    limit: number;
}

/** What ObservabilityTimings offers its takers. */
export interface ObservabilityTimingsContract
    extends Pick<
        ObservabilityTimings,
        | 'emitPerMethod'
        | 'recordRpcTiming'
        | 'recordDbTiming'
        | 'noteRpcCompletion'
        | 'getSlowRpcs'
        | 'getRpcMethodP95'
        | 'resetSlowRpc'
    > {}

@Injectable()
export class ObservabilityTimings implements ObservabilityTimingsContract {
    private readonly logger = getLogger('Observability');

    private lastSeriesWarnAt = 0;

    private readonly slowRpcRing: SlowRpcEntry[] = [];

    // Method names come from Device.Call (attacker-influenced); LRU-bound the
    // distinct-method count so the P95 sample store can't grow without limit.
    private readonly rpcSamples = new BoundedMap<string, TimestampedSample[]>({
        maxSize: tuning.observability.rpcSampleMaxMethods
    });

    // A single bad series (e.g. a NaN prom-client rejects) degrades only that
    // label, not the whole scrape; warns are rate-limited to avoid log floods.
    emitPerMethod(
        timings: BoundedMap<string, RpcMethodStats>,
        metric: string,
        emit: (method: string, s: RpcMethodStats) => void
    ): void {
        for (const [method, s] of timings) {
            try {
                emit(method, s);
            } catch (err) {
                const now = Date.now();
                if (
                    now - this.lastSeriesWarnAt >=
                    tuning.observability.getterWarnMinIntervalMs
                ) {
                    this.lastSeriesWarnAt = now;
                    this.logger.warn(
                        'Skipping bad metric series %s{method=%s}: %s',
                        metric,
                        method,
                        err instanceof Error ? err.message : String(err)
                    );
                }
            }
        }
    }

    private recordTiming(
        timings: BoundedMap<string, RpcMethodStats>,
        method: string,
        durationMs: number
    ): void {
        if (getLevel() < 2) return;
        let stats = timings.get(method);
        if (!stats) {
            stats = {
                count: 0,
                totalMs: 0,
                maxMs: 0,
                minMs: Number.POSITIVE_INFINITY
            };
            timings.set(method, stats);
        }
        stats.count++;
        stats.totalMs += durationMs;
        if (durationMs > stats.maxMs) stats.maxMs = durationMs;
        if (durationMs < stats.minMs) stats.minMs = durationMs;
    }

    recordRpcTiming(method: string, durationMs: number): void {
        this.recordTiming(
            observabilityMetricStore().rpcTimings,
            method,
            durationMs
        );
    }

    recordDbTiming(method: string, durationMs: number): void {
        this.recordTiming(
            observabilityMetricStore().dbTimings,
            method,
            durationMs
        );
    }

    noteRpcCompletion(completion: RpcCompletion): void {
        this.recordRpcTiming(completion.method, completion.ms);
        // Counted at every level so the mean covers the whole process lifetime.
        if (completion.request) {
            observabilityMetricStore().rpcRequests.count++;
            observabilityMetricStore().rpcRequests.totalMs += completion.ms;
        }
        if (getLevel() < 2) return;
        const now = Date.now();
        // Check before recording so the sample doesn't pollute its own P95 baseline.
        const isSlow = this.isAboveSlowThreshold(
            completion.method,
            completion.ms
        );
        this.pushRpcSample({
            name: completion.method,
            value: completion.ms,
            ts: now
        });
        if (!isSlow) return;
        // Grafana dimension: slow RPCs split by human vs automation vs internal.
        incrementLabeledCounter('rpc_slow_total', {
            sender_type: completion.senderType ?? 'user'
        });
        pushRing(
            this.slowRpcRing,
            {
                method: completion.method,
                ms: completion.ms,
                ts: now,
                sender: completion.sender,
                senderType: completion.senderType,
                organizationId: completion.organizationId
            },
            tuning.observability.slowRpcRingSize
        );
    }

    private pushRpcSample(sample: NamedSample): void {
        let series = this.rpcSamples.get(sample.name);
        if (!series) {
            series = [];
            this.rpcSamples.set(sample.name, series);
        }
        series.push({ts: sample.ts, value: sample.value});
        dropExpiredBefore(
            series,
            sample.ts - tuning.observability.rpcSampleWindowMs
        );
        capSeriesSize(series, tuning.observability.rpcSampleMaxPerMethod);
    }

    private isAboveSlowThreshold(method: string, ms: number): boolean {
        const p95 = this.methodP95(method);
        if (p95 === 0) return false;
        return ms > p95 + tuning.observability.slowRpcOffsetMs;
    }

    private methodP95(method: string): number {
        const samples = this.rpcSamples.get(method);
        if (!samples) return 0;
        dropExpiredBefore(
            samples,
            Date.now() - tuning.observability.rpcSampleWindowMs
        );
        if (samples.length < tuning.observability.rpcSampleMinForP95) return 0;
        return percentile(
            samples.map((s) => s.value),
            0.95
        );
    }

    getSlowRpcs(query: SlowRpcQuery): SlowRpcEntry[] {
        const cutoff = Date.now() - query.windowSec * 1000;
        return this.slowRpcRing
            .filter((e) => e.ts >= cutoff)
            .sort((a, b) => b.ms - a.ms)
            .slice(0, query.limit);
    }

    getRpcMethodP95(method: string): number {
        return this.methodP95(method);
    }

    resetSlowRpc(): void {
        this.slowRpcRing.length = 0;
        this.rpcSamples.clear();
        observabilityMetricStore().rpcRequests.count = 0;
        observabilityMetricStore().rpcRequests.totalMs = 0;
    }
}
