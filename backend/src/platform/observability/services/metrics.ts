import {
    Counter,
    type CounterConfiguration,
    Gauge,
    type GaugeConfiguration,
    Histogram,
    type HistogramConfiguration
} from 'prom-client';

import {registry} from './registry';

// The one place metrics are declared: each call registers in the platform registry.
// A duplicate name throws from prom-client on purpose (no get-or-create).

export type CounterOptions<T extends string> = Omit<
    CounterConfiguration<T>,
    'registers'
>;
export type HistogramOptions<T extends string> = Omit<
    HistogramConfiguration<T>,
    'registers'
>;
export type GaugeOptions<T extends string> = Omit<
    GaugeConfiguration<T>,
    'registers'
>;

export function counter<T extends string = string>(
    options: CounterOptions<T>
): Counter<T> {
    return new Counter<T>({...options, registers: [registry]});
}

export function histogram<T extends string = string>(
    options: HistogramOptions<T>
): Histogram<T> {
    return new Histogram<T>({...options, registers: [registry]});
}

export function gauge<T extends string = string>(
    options: GaugeOptions<T>
): Gauge<T> {
    return new Gauge<T>({...options, registers: [registry]});
}
