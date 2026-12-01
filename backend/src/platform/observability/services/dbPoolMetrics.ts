import {onDbHoldChange} from '../../database/services/databaseDbCallTiming.service';
import {readWindowPeak} from '../utils/observabilityDbWindowPeak.util';
import {counter, gauge} from './metrics';
import {observabilityDbPoolMetrics} from './ports/dbPoolMetrics.slot';

import type {Pool} from 'pg';
import type {Counter} from 'prom-client';
import type {GateSource} from './observabilityDbPoolMetrics.service';

// Pool signals a 10 s scrape of live gauges cannot give: time at each permit
// level, time a priority waited while a connection was free, connections each
// kind of work held and was granted, connection churn, and how many
// connections each kind of work held at its peak.

export {
    HOLD_PEAK_WINDOW_MS,
    newWindowPeak,
    noteWindowPeak,
    readWindowPeak
} from '../utils/observabilityDbWindowPeak.util';

export type {WindowPeak} from '../utils/observabilityDbWindowPeak.util';

function advance(
    counter: Counter<string>,
    labels: Record<string, string>,
    total: number
): void {
    observabilityDbPoolMetrics().advance(counter, labels, total);
}

counter({
    name: 'fm_db_gate_in_use_seconds_total',
    help: 'Seconds the pool gate spent with this many permits in use',
    labelNames: ['pool', 'in_use'],
    collect() {
        for (const [pool, gate] of observabilityDbPoolMetrics().gateEntries()) {
            gate.gateOccupancy().msAtInUse.forEach((ms, inUse) => {
                advance(this, {pool, in_use: String(inUse)}, ms / 1000);
            });
        }
    }
});

counter({
    name: 'fm_db_gate_wait_with_room_seconds_total',
    help: 'Seconds a priority had a waiter at the pool gate while a connection it may use was free',
    labelNames: ['pool', 'priority'],
    collect() {
        for (const [pool, gate] of observabilityDbPoolMetrics().gateEntries()) {
            const room = gate.gateOccupancy().msWaitingWithRoom;
            advance(
                this,
                {pool, priority: 'foreground'},
                room.foreground / 1000
            );
            advance(
                this,
                {pool, priority: 'background'},
                room.background / 1000
            );
        }
    }
});

const SHARES = ['guaranteed', 'borrowed'] as const;

counter({
    name: 'fm_db_gate_workload_held_seconds_total',
    help: 'Connection-seconds one kind of work held through the pool gate, within its cap (guaranteed) or above it on idle connections (borrowed)',
    labelNames: ['pool', 'workload', 'share'],
    collect() {
        for (const [pool, gate] of observabilityDbPoolMetrics().gateEntries()) {
            const workloads = gate.gateOccupancy().workloads;
            for (const [workload, sums] of Object.entries(workloads)) {
                for (const share of SHARES) {
                    advance(
                        this,
                        {pool, workload, share},
                        sums.msHeld[share] / 1000
                    );
                }
            }
        }
    }
});

counter({
    name: 'fm_db_gate_workload_grants_total',
    help: 'Connections the pool gate granted to one kind of work, within its cap (guaranteed) or above it on idle connections (borrowed)',
    labelNames: ['pool', 'workload', 'share'],
    collect() {
        for (const [pool, gate] of observabilityDbPoolMetrics().gateEntries()) {
            const workloads = gate.gateOccupancy().workloads;
            for (const [workload, sums] of Object.entries(workloads)) {
                for (const share of SHARES) {
                    advance(this, {pool, workload, share}, sums.grants[share]);
                }
            }
        }
    }
});

const opened = counter({
    name: 'fm_db_pool_connections_opened_total',
    help: 'PostgreSQL connections opened by the pool',
    labelNames: ['pool']
});

const closed = counter({
    name: 'fm_db_pool_connections_closed_total',
    help: 'PostgreSQL connections the pool closed or lost',
    labelNames: ['pool']
});

export function watchDbGate(pool: string, gate: GateSource): void {
    observabilityDbPoolMetrics().watchGate(pool, gate);
}

export function watchPoolConnections(pool: string, pg: Pool): void {
    pg.on('connect', () => opened.inc({pool}));
    pg.on('remove', () => closed.inc({pool}));
}

gauge({
    name: 'fm_db_calls_holding_peak',
    help: 'Most connections this method held at once in the last complete 10 s window',
    labelNames: ['method', 'priority', 'path'],
    collect() {
        const now = Date.now();
        for (const [
            key,
            peak
        ] of observabilityDbPoolMetrics().holdPeakEntries()) {
            const [method, priority, path] = key.split('\n');
            this.set({method, priority, path}, readWindowPeak(peak, now));
        }
    }
});

// Holds are seen only for timed calls (FM_DB_TIMING_DETAIL).
export function startHoldPeaks(): void {
    onDbHoldChange((timing, holding) => {
        observabilityDbPoolMetrics().noteHold(timing, holding);
    });
}
