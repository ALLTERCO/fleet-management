import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {getLevel} from '../level';
import {percentile} from '../utils/util/percentile';
import {pushRing} from '../utils/util/ringBuffer';

export interface InitDurationEntry {
    shellyID: string;
    durationMs: number;
    ts: number;
}

export interface InitDurationStats {
    avgMs: number;
    p95Ms: number;
    p99Ms: number;
    maxMs: number;
    samples: number;
}

/** What ObservabilityInitDurations offers its takers. */
export interface ObservabilityInitDurationsContract
    extends Pick<
        ObservabilityInitDurations,
        'record' | 'list' | 'reset' | 'stats'
    > {}

@Injectable()
export class ObservabilityInitDurations
    implements ObservabilityInitDurationsContract
{
    private readonly initDurations: InitDurationEntry[] = [];

    record(shellyID: string, durationMs: number): void {
        if (getLevel() < 2) return;
        pushRing(
            this.initDurations,
            {shellyID, durationMs: Math.round(durationMs), ts: Date.now()},
            tuning.observability.initDurationRingSize
        );
    }

    list(): InitDurationEntry[] {
        return [...this.initDurations];
    }

    reset(): void {
        this.initDurations.length = 0;
    }

    stats(): InitDurationStats | null {
        if (this.initDurations.length === 0) return null;
        const values = this.initDurations.map((d) => d.durationMs);
        const sorted = [...values].sort((a, b) => a - b);
        const sum = sorted.reduce((a, b) => a + b, 0);
        return {
            avgMs: Math.round(sum / sorted.length),
            p95Ms: percentile(values, 0.95),
            p99Ms: percentile(values, 0.99),
            maxMs: sorted[sorted.length - 1],
            samples: sorted.length
        };
    }
}
