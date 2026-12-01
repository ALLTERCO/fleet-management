import {Injectable} from '@nestjs/common';

import {readyDeviceLoad} from '../ports/deviceLoad.slot';

// Builds the saved devices from the store into the in-memory collector. It
// lives above the database layer so PostgresProvider never imports devices.

import {tuning} from '../../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {IdentityAccessDirectoryFacade} from '../../../../identity-access/public/facade/identityAccess.directory.facade';
import * as DeviceCollector from '../DeviceCollector';
import ShellyDeviceFactory from '../ShellyDeviceFactory';
import {
    clearFailure,
    currentRun,
    getFailure,
    pruneFailuresNotIn,
    recordFailure,
    recordRun
} from './deviceLoadLedger';

import type {get_resp_t} from '../../../../../platform/database/PostgresProvider';

interface LoadSelection {
    rows: get_resp_t[];
    totalRows: number;
    skippedForeign: number;
    skippedRegistered: number;
    // Rejected rows at their failed version: not fetched, still a gap.
    heldBack: string[];
    // Waiting rows at their seen version: not fetched, still waiting.
    waitingHeldBack: number;
    // Every external id the store holds, so a deleted row stops being a gap.
    presentIds: Set<string>;
}

/** What DeviceLoad offers its takers. */
export interface DeviceLoadContract
    extends Pick<DeviceLoad, 'loadSavedDevices'> {}

@Injectable()
export class DeviceLoad implements DeviceLoadContract {
    constructor(
        private readonly identityAccessDirectory: IdentityAccessDirectoryFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private readonly logger = getLogger('postgres');

    // Ids on the gap line, so a fleet-wide gap cannot produce a megabyte log line.
    private readonly GAP_LOG_ID_LIMIT = 50;

    // Row version of each row still waiting for its first report, so a reconcile
    // tick re-reads it only after it changes.
    private readonly waitingVersions = new Map<string, number>();

    // Runs legacy-snapshot method backfills with bounded concurrency so a 10k-
    // device boot doesn't fan out 10k pg writes at once. Errors per row are
    // logged and skipped; returns the count of rows successfully written.
    private async runBoundedBackfills(
        backfills: ReadonlyArray<{externalId: string; jdoc: any}>
    ): Promise<number> {
        if (backfills.length === 0) return 0;
        const CONCURRENCY = tuning.device.bootBackfillConcurrency;
        let written = 0;
        for (let i = 0; i < backfills.length; i += CONCURRENCY) {
            const chunk = backfills.slice(i, i + CONCURRENCY);
            const results = await Promise.allSettled(
                chunk.map((b) => PostgresProvider.store(b.externalId, b.jdoc))
            );
            for (let j = 0; j < results.length; j++) {
                const r = results[j];
                if (r.status === 'fulfilled') {
                    written++;
                } else {
                    this.logger.warn(
                        'failed to backfill methods id=[%s] err=[%s]',
                        chunk[j].externalId,
                        String(r.reason)
                    );
                }
            }
        }
        return written;
    }

    // A row with no usable `updated` reads as one fixed version across runs.
    private rowUpdatedMs(row: Pick<get_resp_t, 'updated'>): number {
        return row.updated instanceof Date ? row.updated.getTime() : 0;
    }

    // The collector is keyed by shellyID; a row whose jdoc lost it can still be
    // tracked under the external id it was stored with.
    private rowDeviceKey(row: get_resp_t): string {
        const shellyID = (row.jdoc as {shellyID?: unknown})?.shellyID;
        return typeof shellyID === 'string' ? shellyID : row.external_id;
    }

    // Accept stores {shellyID, status} and auto-admit no jdoc before the device's
    // first registration; a sleeper sends that snapshot on its next wake.
    private awaitsFirstReport(row: get_resp_t): boolean {
        const jdoc = row.jdoc as Record<string, unknown> | null;
        if (!jdoc) return true;
        const keys = Object.keys(jdoc);
        // An empty object is a broken row, not a pending one.
        return (
            keys.length > 0 &&
            keys.every((key) => key === 'shellyID' || key === 'status')
        );
    }

    // A row that never reaches the collector is a device the fleet has lost, so
    // the reason is kept next to the count instead of being discarded.
    private recordDeviceLoadFailure(
        row: get_resp_t,
        error: unknown,
        retryable: boolean
    ): void {
        const err = error instanceof Error ? error : new Error(String(error));
        const updatedMs = this.rowUpdatedMs(row);
        const previous = getFailure(row.external_id);
        const sameVersion = previous?.updatedMs === updatedMs;
        // The same failure on the same row version already logged its stack once.
        const repeated =
            sameVersion &&
            previous.errorName === err.name &&
            previous.message === err.message;
        const attempts = sameVersion ? previous.attempts + 1 : 1;
        // Capped exponential backoff, counted in load runs, so a row that always throws stops costing every tick.
        const waitRuns = Math.min(
            2 ** (attempts - 1),
            tuning.device.loadRetryMaxRuns
        );
        this.logger.error(
            'failed to load saved device id=[%s] err=[%s] attempt=%d next-retry-runs=%s',
            row.external_id,
            repeated ? err.message : (err.stack ?? err.message),
            attempts,
            retryable ? waitRuns : 'on-change'
        );
        this.observabilityRecorder.incrementCounter('device_load_failures');
        recordFailure({
            rowId: row.id,
            externalId: row.external_id,
            updatedMs,
            errorName: err.name,
            message: err.message,
            stack: err.stack,
            failedAtMs: Date.now(),
            retryable,
            attempts,
            retryAtRun: currentRun() + waitRuns
        });
    }

    // A rejected row fails again until it changes; a thrown one waits out its backoff.
    private failedUnchanged(
        row: Pick<get_resp_t, 'external_id' | 'updated'>
    ): boolean {
        const failure = getFailure(row.external_id);
        return (
            failure !== undefined &&
            failure.updatedMs === this.rowUpdatedMs(row) &&
            (!failure.retryable || failure.retryAtRun > currentRun())
        );
    }

    // Boot builds every row it is allowed to, so the full snapshot read is the
    // price of a cold start.
    private async selectRowsForBoot(
        allowedSet: Set<string> | null
    ): Promise<LoadSelection> {
        const devices = await PostgresProvider.get();
        const rows = allowedSet
            ? devices.filter((row) => allowedSet.has(row.external_id))
            : devices;
        return {
            rows,
            totalRows: devices.length,
            skippedForeign: devices.length - rows.length,
            skippedRegistered: 0,
            heldBack: [],
            waitingHeldBack: 0,
            presentIds: new Set(devices.map((row) => row.external_id))
        };
    }

    // A reconcile tick reads only row versions and fetches a snapshot for the
    // rows memory lacks, so a healthy tick never reads a JSONB column.
    private async selectRowsForReconcile(
        allowedSet: Set<string> | null
    ): Promise<LoadSelection> {
        const versions = await PostgresProvider.listDeviceRowVersions();
        let skippedForeign = 0;
        let skippedRegistered = 0;
        const heldBack: string[] = [];
        let waitingHeldBack = 0;
        const missingIds: number[] = [];
        for (const version of versions) {
            if (allowedSet && !allowedSet.has(version.external_id)) {
                skippedForeign++;
            } else if (DeviceCollector.getDevice(version.external_id)) {
                skippedRegistered++;
                this.waitingVersions.delete(version.external_id);
            } else if (this.failedUnchanged(version)) {
                heldBack.push(version.external_id);
            } else if (
                this.waitingVersions.get(version.external_id) ===
                this.rowUpdatedMs(version)
            ) {
                waitingHeldBack++;
            } else {
                missingIds.push(version.id);
            }
        }
        return {
            rows: await PostgresProvider.getBatchByIds(missingIds),
            totalRows: versions.length,
            skippedForeign,
            skippedRegistered,
            heldBack,
            waitingHeldBack,
            presentIds: new Set(versions.map((row) => row.external_id))
        };
    }

    /**
     * Register saved devices from the store into the in-memory collector.
     *
     * Boot calls it with no options to register every saved device. With
     * `skipRegistered`, rows already present in the collector are left untouched
     * (never torn down and replaced), so a running FM can pick up devices inserted
     * out-of-band without a restart. Returns the number of devices newly
     * registered.
     */
    async loadSavedDevices(options?: {
        skipRegistered?: boolean;
        orgId?: string;
    }): Promise<number> {
        // A caller-supplied org scopes the reconcile to that tenant so it cannot
        // register another org's rows; otherwise fall back to the deployment pin.
        // Boot passes neither and loads every saved device.
        const scopeOrg =
            options?.orgId ??
            this.identityAccessDirectory.getDeploymentTopology().clientOrgId;
        let allowedSet: Set<string> | null = null;
        if (scopeOrg) {
            allowedSet = new Set(
                await PostgresProvider.listOrgDevices(scopeOrg)
            );
            this.logger.info(
                'loadSavedDevices scoped to org %s — %d device(s)',
                scopeOrg,
                allowedSet.size
            );
        }
        const selection = options?.skipRegistered
            ? await this.selectRowsForReconcile(allowedSet)
            : await this.selectRowsForBoot(allowedSet);
        const {rows, totalRows, skippedForeign} = selection;
        pruneFailuresNotIn(selection.presentIds);
        for (const externalId of Array.from(this.waitingVersions.keys())) {
            if (!selection.presentIds.has(externalId)) {
                this.waitingVersions.delete(externalId);
            }
        }
        let {skippedRegistered} = selection;
        this.logger.info('found %s saved devices', totalRows);
        let registered = 0;
        // Defer legacy-snapshot backfills so the boot loop is pure reads; the
        // writes run concurrently (pool-bounded) after every device is in
        // memory. A 10k-device boot used to block on N serial writes.
        const backfills: Array<{externalId: string; jdoc: any}> = [];
        // Every row the run is responsible for, so the gap is membership in the
        // collector rather than arithmetic on a counter.
        const attempted: string[] = [...selection.heldBack];
        // Held-back rows failed at this version already.
        const failed = new Set<string>(selection.heldBack);
        const awaiting: string[] = [];
        for (const external of rows) {
            const deviceKey = this.rowDeviceKey(external);
            // The snapshot key can differ from the row key; memory wins either way.
            if (
                options?.skipRegistered &&
                DeviceCollector.getDevice(deviceKey)
            ) {
                skippedRegistered++;
                continue;
            }
            if (this.awaitsFirstReport(external)) {
                awaiting.push(deviceKey);
                this.waitingVersions.set(
                    external.external_id,
                    this.rowUpdatedMs(external)
                );
                continue;
            }
            this.waitingVersions.delete(external.external_id);
            attempted.push(deviceKey);
            try {
                const device = ShellyDeviceFactory.fromDatabase(external);
                if (device) {
                    DeviceCollector.register(device);
                    registered++;
                    clearFailure(external.external_id);
                    const stored = (external.jdoc as {methods?: unknown})
                        .methods;
                    const stale = !Array.isArray(stored) || stored.length === 0;
                    if (stale && device.methods.length > 0) {
                        backfills.push({
                            externalId: external.external_id,
                            jdoc: {...external.jdoc, methods: device.methods}
                        });
                    }
                } else {
                    failed.add(deviceKey);
                    this.recordDeviceLoadFailure(
                        external,
                        new Error('stored row rejected by the device factory'),
                        false
                    );
                }
            } catch (error) {
                failed.add(deviceKey);
                this.recordDeviceLoadFailure(external, error, true);
            }
        }
        const backfilledMethods = await this.runBoundedBackfills(backfills);
        if (backfilledMethods > 0) {
            this.logger.info(
                'Backfilled methods on %d device row(s) (legacy snapshots).',
                backfilledMethods
            );
        }

        const missing = attempted.filter(
            (key) => !DeviceCollector.getDevice(key)
        );
        const failedCount = missing.filter((key) => failed.has(key)).length;
        recordRun({
            rows: totalRows,
            registered,
            gap: missing.length,
            failed: failedCount
        });
        this.observabilityRecorder.setGauge(
            'device_load_waiting',
            awaiting.length + selection.waitingHeldBack
        );
        this.logRunOutcome({
            missing,
            failedCount,
            awaiting,
            skippedForeign,
            skippedRegistered,
            registered
        });
        return registered;
    }

    private logRunOutcome(run: {
        missing: string[];
        failedCount: number;
        awaiting: string[];
        skippedForeign: number;
        skippedRegistered: number;
        registered: number;
    }): void {
        const {
            missing,
            failedCount,
            awaiting,
            skippedForeign,
            skippedRegistered,
            registered
        } = run;
        if (missing.length > 0) {
            this.logger.error(
                'device load gap: %s saved device(s) missing from the collector (%s failed to build, %s not loaded yet): %s',
                missing.length,
                failedCount,
                missing.length - failedCount,
                missing.slice(0, this.GAP_LOG_ID_LIMIT).join(', ')
            );
        }
        if (awaiting.length > 0) {
            this.logger.info(
                '%s saved device(s) have no device snapshot yet; each registers on its next report: %s',
                awaiting.length,
                awaiting.slice(0, this.GAP_LOG_ID_LIMIT).join(', ')
            );
        }
        if (skippedForeign > 0) {
            this.logger.info(
                'skipped %s device(s) outside FM_CLIENT_ORG_ID',
                skippedForeign
            );
        }
        if (skippedRegistered > 0) {
            this.logger.info(
                'reconcile: %s device(s) already registered, %s newly registered',
                skippedRegistered,
                registered
            );
        }
    }
}

export function loadSavedDevices(
    ...args: Parameters<DeviceLoad['loadSavedDevices']>
): ReturnType<DeviceLoad['loadSavedDevices']> {
    return readyDeviceLoad().loadSavedDevices(...args);
}
