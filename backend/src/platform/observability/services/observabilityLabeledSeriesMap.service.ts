import {Injectable} from '@nestjs/common';

import {BoundedMap} from '../../shared/services/boundedMap';
import {getLogger} from '../../shared/services/logging/logger';

export interface LabeledSeries {
    name: string;
    labels: Record<string, string>;
    value: number;
}

export interface LabeledSeriesMapOptions {
    /** Max distinct label-sets retained per metric name. */
    perNameMax: number;
    /** Max distinct metric names tracked, LRU. */
    nameMax: number;
    /** Counters: fold label-sets beyond the cap into one `overflow="other"`
     *  bucket so the series stays monotonic. Gauges: false (can't be summed),
     *  so excess is LRU-evicted within its own name group. */
    overflowExcess: boolean;
}

// Per-metric-name bounded store: isolating each name's label-sets stops a
// high-cardinality series from evicting core series or breaking rate().
/** What LabeledSeriesMap offers its takers. */
export interface LabeledSeriesMapContract
    extends Pick<
        LabeledSeriesMap,
        'get' | 'set' | 'values' | 'entries' | 'clearName' | 'clear' | 'size'
    > {}

@Injectable()
export class LabeledSeriesMap implements LabeledSeriesMapContract {
    private readonly logger = getLogger('observability');
    private readonly perNameMax: number;
    private readonly overflowExcess: boolean;
    private readonly byName: BoundedMap<
        string,
        BoundedMap<string, LabeledSeries>
    >;

    constructor(options: LabeledSeriesMapOptions) {
        this.perNameMax = Math.max(2, options.perNameMax);
        this.overflowExcess = options.overflowExcess;
        this.byName = new BoundedMap({maxSize: options.nameMax});
    }

    get(key: string): LabeledSeries | undefined {
        const name = nameOfKey(key);
        if (name === undefined) return undefined;
        return this.byName.get(name)?.get(key);
    }

    set(key: string, series: LabeledSeries): void {
        let sameName = this.byName.get(series.name);
        if (!sameName) {
            // +1 reserves a slot for the overflow bucket so it never evicts a
            // real series; real-series admission is still gated at perNameMax.
            sameName = new BoundedMap({maxSize: this.perNameMax + 1});
            this.byName.set(series.name, sameName);
        }
        // Known key updates in place; never trips the cap.
        if (sameName.has(key)) {
            sameName.set(key, series);
            return;
        }
        if (sameName.size >= this.perNameMax) {
            this.admitBeyondCap(sameName, series);
            return;
        }
        sameName.set(key, series);
    }

    private readonly cappedNames = new Set<string>();

    private admitBeyondCap(
        sameName: BoundedMap<string, LabeledSeries>,
        series: LabeledSeries
    ): void {
        if (!this.overflowExcess) {
            // Gauges can't fold into an overflow bucket, so excess label-sets
            // are LRU-evicted. Warn once per name so the drop isn't silent.
            if (!this.cappedNames.has(series.name)) {
                this.cappedNames.add(series.name);
                this.logger.warn(
                    'metric %s exceeded its %d label-set cap; oldest label-sets dropped',
                    series.name,
                    this.perNameMax
                );
            }
            sameName.set(makeKey(series.name, series.labels), series);
            return;
        }
        const overflowLabels = {overflow: 'other'};
        const overflowKey = makeKey(series.name, overflowLabels);
        const existing = sameName.get(overflowKey);
        sameName.set(overflowKey, {
            name: series.name,
            labels: overflowLabels,
            value: (existing?.value ?? 0) + series.value
        });
    }

    *values(): IterableIterator<LabeledSeries> {
        for (const sameName of this.byName.values())
            for (const series of sameName.values()) yield series;
    }

    *entries(): IterableIterator<[string, LabeledSeries]> {
        for (const sameName of this.byName.values())
            for (const [key, series] of sameName.entries()) yield [key, series];
    }

    clearName(name: string): void {
        this.byName.delete(name);
    }

    clear(): void {
        this.byName.clear();
    }

    get size(): number {
        let total = 0;
        for (const sameName of this.byName.values()) total += sameName.size;
        return total;
    }
}

// Keys are JSON.stringify({name, labels}); recover the name for group lookup.
function nameOfKey(key: string): string | undefined {
    try {
        const parsed = JSON.parse(key) as {name?: unknown};
        return typeof parsed.name === 'string' ? parsed.name : undefined;
    } catch {
        return undefined;
    }
}

function makeKey(name: string, labels: Record<string, string>): string {
    return JSON.stringify({name, labels});
}
