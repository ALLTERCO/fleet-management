import {Injectable} from '@nestjs/common';

import {readyDeviceLoadLedger} from '../ports/deviceLoadLedger.slot';

// Keeps why each saved row failed to load, so the reconcile knows which rows to retry.

import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';

export interface DeviceLoadFailure {
    rowId: number;
    externalId: string;
    updatedMs: number;
    errorName: string;
    message: string;
    stack?: string;
    failedAtMs: number;
    // A thrown construction may be transient; a rejected row is not.
    retryable: boolean;
    // Failed attempts at this row version; sets the backoff.
    attempts: number;
    // The first load run allowed to build the row again.
    retryAtRun: number;
}

export interface DeviceLoadCounts {
    rows: number;
    registered: number;
    gap: number;
    // Gap rows whose build threw or was rejected; the rest are not loaded yet.
    failed: number;
}

/** What DeviceLoadLedger offers its takers. */
export interface DeviceLoadLedgerContract
    extends Pick<
        DeviceLoadLedger,
        | 'recordRun'
        | 'getCounts'
        | 'currentRun'
        | 'recordFailure'
        | 'getFailure'
        | 'clearFailure'
        | 'listFailures'
        | 'pruneFailuresNotIn'
    > {}

@Injectable()
export class DeviceLoadLedger implements DeviceLoadLedgerContract {
    // Small on purpose: this is a diagnostic tail, not a queue.
    // shortcut: above 100 failing rows evicted entries lose held and repeat-log state, upgrade if a fleet sees that many.
    private readonly MAX_FAILURES = 100;

    private readonly failures = new BoundedMap<string, DeviceLoadFailure>({
        maxSize: this.MAX_FAILURES
    });

    private counts: DeviceLoadCounts = {
        rows: 0,
        registered: 0,
        gap: 0,
        failed: 0
    };

    private runs = 0;

    constructor(private readonly observabilityRecorder: ObservabilityRecorder) {
        this.observabilityRecorder.registerModule('deviceLoad', {
            stats: () => ({
                rows: this.counts.rows,
                registered: this.counts.registered,
                gap: this.counts.gap,
                failed: this.failures.size,
                backingOff: this.listFailures().filter(
                    (f) => f.retryAtRun > this.runs
                ).length,
                failedIds: Array.from(this.failures.keys()).join(',')
            }),
            topology: {
                role: 'source',
                cluster: 'ingest',
                zone: 'device_admission',
                downstreams: ['devices'],
                label: 'Device Load',
                description: 'Saved device rows registered into memory',
                route: '/monitoring/device-ingest'
            }
        });
    }

    /** Record one load pass and publish its gauges. */
    recordRun(run: DeviceLoadCounts): void {
        this.counts = run;
        this.runs++;
        this.observabilityRecorder.setGauge('device_load_rows', run.rows);
        this.observabilityRecorder.setGauge(
            'device_load_registered',
            run.registered
        );
        this.observabilityRecorder.setGauge('device_load_gap', run.gap);
        this.observabilityRecorder.setGauge('device_load_failed', run.failed);
    }

    getCounts(): DeviceLoadCounts {
        return this.counts;
    }

    /** Index of the load run in progress, the clock for the retry backoff. */
    currentRun(): number {
        return this.runs;
    }

    /** Newest failure wins: the latest reason is the one worth acting on. */
    recordFailure(failure: DeviceLoadFailure): void {
        this.failures.set(failure.externalId, failure);
    }

    getFailure(externalId: string): DeviceLoadFailure | undefined {
        return this.failures.get(externalId);
    }

    clearFailure(externalId: string): void {
        this.failures.delete(externalId);
    }

    listFailures(): DeviceLoadFailure[] {
        return Array.from(this.failures.values());
    }

    /** A row deleted from the store is no longer a gap, so its entry goes too. */
    pruneFailuresNotIn(presentExternalIds: Set<string>): void {
        for (const externalId of Array.from(this.failures.keys())) {
            if (!presentExternalIds.has(externalId))
                this.failures.delete(externalId);
        }
    }
}

export function recordRun(
    ...args: Parameters<DeviceLoadLedger['recordRun']>
): ReturnType<DeviceLoadLedger['recordRun']> {
    return readyDeviceLoadLedger().recordRun(...args);
}

export function getCounts(
    ...args: Parameters<DeviceLoadLedger['getCounts']>
): ReturnType<DeviceLoadLedger['getCounts']> {
    return readyDeviceLoadLedger().getCounts(...args);
}

export function currentRun(
    ...args: Parameters<DeviceLoadLedger['currentRun']>
): ReturnType<DeviceLoadLedger['currentRun']> {
    return readyDeviceLoadLedger().currentRun(...args);
}

export function recordFailure(
    ...args: Parameters<DeviceLoadLedger['recordFailure']>
): ReturnType<DeviceLoadLedger['recordFailure']> {
    return readyDeviceLoadLedger().recordFailure(...args);
}

export function getFailure(
    ...args: Parameters<DeviceLoadLedger['getFailure']>
): ReturnType<DeviceLoadLedger['getFailure']> {
    return readyDeviceLoadLedger().getFailure(...args);
}

export function clearFailure(
    ...args: Parameters<DeviceLoadLedger['clearFailure']>
): ReturnType<DeviceLoadLedger['clearFailure']> {
    return readyDeviceLoadLedger().clearFailure(...args);
}

export function listFailures(
    ...args: Parameters<DeviceLoadLedger['listFailures']>
): ReturnType<DeviceLoadLedger['listFailures']> {
    return readyDeviceLoadLedger().listFailures(...args);
}

export function pruneFailuresNotIn(
    ...args: Parameters<DeviceLoadLedger['pruneFailuresNotIn']>
): ReturnType<DeviceLoadLedger['pruneFailuresNotIn']> {
    return readyDeviceLoadLedger().pruneFailuresNotIn(...args);
}
