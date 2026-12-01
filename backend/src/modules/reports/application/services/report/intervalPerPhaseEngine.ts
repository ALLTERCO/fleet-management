// Per-phase interval engine — the kind=interval + per_phase=true branch of
// Report.Generate (the summed-phase branch is intervalEngine).
//
// Per-phase 15-minute energy dump: one row per device per bucket carrying the
// consumed (act) and returned (ret) energy for EACH phase a/b/c, read straight
// from the 15-minute rows WITHOUT summing the phases. The standard
// consumption/returned_energy reports collapse phases into one device total;
// this one preserves them so callers can apply their own clamp-orientation
// correction (e.g. abs per phase for reversed CT clamps).
//
// Output columns:
//   bucket, device, a_act_kwh, a_ret_kwh, b_act_kwh, b_ret_kwh, c_act_kwh, c_ret_kwh,
//   complete
//
// Reuses the timeseries fast path: bucket-aligned windows, each a bounded COPY
// streamed straight through gzip (no per-row JS).

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import {tuning} from '../../../../../platform/config';
import {GRANULARITY_MAP} from '../../../../../platform/config/energy';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    type CsvMeta,
    UPLOADS_DIR
} from '../../../../../platform/shared/csvExport';
import {notDeletedSql} from '../../../../devices/application/utils/device/notDeletedSql';
import {EnergyReportExportFacade} from '../../../../energy/public/facade/energy.reportExport.facade';
import {
    bindReportArtifactOwner,
    reportCsvArtifactFormat,
    resolveScopeForGenerate
} from './engineHelpers';
import {writeReportGeneratedAudit} from './reportAudit';
import {
    enterReportPhase,
    type ReportJobContext,
    reportWritingProgress
} from './reportJobContext';
import {
    assertReportSafety,
    bucketSizeMs,
    estimateReportRows
} from './reportSafety';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {ExportGapSpec} from '../../../../energy/public/types/energy.reportRead.types';

const PHASES = ['a', 'b', 'c'] as const;
const HEADER_COLS = [
    'bucket',
    'device',
    'a_act_kwh',
    'a_ret_kwh',
    'b_act_kwh',
    'b_ret_kwh',
    'c_act_kwh',
    'c_ret_kwh',
    'complete'
] as const;
const PER_PHASE_TAGS = ['total_act_energy', 'total_act_ret_energy'];

// Build the formatted COPY SELECT for one window. All inlined values are
// numeric device ids, a granularity token from GRANULARITY_MAP, and ISO
// timestamps — no caller-supplied strings reach the SQL.
export function buildWindowSql(
    energyExport: EnergyReportExportFacade,
    ids: number[],
    interval: string,
    from: Date,
    to: Date,
    deviceAliases?: Readonly<Record<number, string>>,
    // Without gap sources nothing is known about any row, so every cell says unknown.
    gaps: ExportGapSpec = {
        tags: [],
        generations: [],
        trackedDevices: [],
        untrackedOwners: ids
    }
): string {
    const idList = ids.map((n) => Math.trunc(Number(n))).join(',');
    const cols = PHASES.flatMap((p) => [
        `round((sum(e.sum_val) FILTER (WHERE e.tag = 'total_act_energy'` +
            ` AND e.phase = '${p}')) :: numeric / 1000, 4) AS ${p}_act_kwh`,
        `round((sum(e.sum_val) FILTER (WHERE e.tag = 'total_act_ret_energy'` +
            ` AND e.phase = '${p}')) :: numeric / 1000, 4) AS ${p}_ret_kwh`
    ]).join(', ');
    const gapsCte = energyExport.exportGapsCteSql(gaps, {ids, from, to});
    return (
        `${gapsCte}SELECT to_char(e.tb AT TIME ZONE 'UTC', 'Dy Mon DD YYYY HH24:MI:SS')` +
        ` || ' GMT+0000 (Coordinated Universal Time)' AS bucket, ` +
        `COALESCE(max(${energyExport.virtualDeviceAliasSql('e.device', deviceAliases)}), ` +
        `max(dl.jdoc->>'name'), max(dl.external_id),` +
        ` e.device::text) AS device, ${cols}, ` +
        `${energyExport.exportCompleteSql(gaps, {bucket: 'e.tb', device: 'e.device', interval, scopeIds: ids})} ` +
        `FROM (SELECT time_bucket('${interval}', bucket) AS tb, device,` +
        ` tag, phase, sum_val FROM device_em.fn_logical_energy_15min_rows(` +
        `ARRAY[${idList}]::integer[], ` +
        `'${from.toISOString()}'::timestamptz, ` +
        `'${to.toISOString()}'::timestamptz, ` +
        `ARRAY['total_act_energy', 'total_act_ret_energy']::varchar(30)[]) ` +
        `WHERE phase IN ('a', 'b', 'c')) e ` +
        `LEFT JOIN device.list dl ON dl.id = e.device ` +
        `WHERE ${notDeletedSql('dl')} ` +
        `GROUP BY e.tb, e.device ORDER BY e.tb, e.device`
    );
}

export async function generatePerPhaseIntervalReport(
    rawParams: unknown,
    sender: Caller,
    context: ReportJobContext | undefined,
    energyExport: EnergyReportExportFacade
): Promise<CsvMeta & {rows?: number}> {
    const params = (rawParams ?? {}) as {
        from?: unknown;
        to?: unknown;
        granularity?: unknown;
    };
    const {from, to, granularity} = params;
    if (typeof from !== 'string' || typeof to !== 'string') {
        throw RpcError.InvalidParams('from and to are required ISO timestamps');
    }
    if (typeof granularity !== 'string' || !GRANULARITY_MAP[granularity]) {
        throw RpcError.InvalidParams(
            `Invalid granularity "${String(granularity)}". Valid options: ` +
                Object.keys(GRANULARITY_MAP).join(', ')
        );
    }
    const interval = GRANULARITY_MAP[granularity];
    const generateStart = Date.now();

    const {shellyIDs, scope} = await resolveScopeForGenerate(
        params as never,
        sender
    );
    const resolved = await PostgresProvider.resolveDeviceIds(shellyIDs);
    requireOrganizationId(sender, {
        organizationId: (params as {organizationId?: string}).organizationId
    });
    const {internalIds, idMap} = resolved;
    if (!internalIds.length) throw RpcError.NotFound('device_ids');

    const safety = {
        deviceCount: internalIds.length,
        from: new Date(from),
        to: new Date(to),
        granularity,
        seriesCount: 1
    };
    assertReportSafety(safety);
    if (context) context.estimatedRows = estimateReportRows(safety);
    await enterReportPhase(context, 'streaming', {
        estimatedRows: context?.estimatedRows
    });
    await context?.throwIfCancelled();
    const gaps = await energyExport.readExportGapSources(
        await energyExport.defaultEnergyRepository(),
        sender,
        {
            scope: {internalIds, idMap},
            tags: PER_PHASE_TAGS,
            from: new Date(from),
            to: new Date(to)
        }
    );

    // Bucket-aligned windows so each COPY is a bounded statement. Size by
    // UNDERLYING rows read, not output rows: this report reads 6 series per
    // device per bucket (phases a/b/c × act/ret tags), so divide the target by
    // device_count × 6. Sizing by output rows alone made windows ~6× too large
    // and a full-year all-device COPY blew the per-statement timeout.
    const SERIES_PER_DEVICE = PHASES.length * 2; // a/b/c × {act, ret}
    const windowMs =
        bucketSizeMs(granularity) *
        Math.max(
            1,
            Math.floor(
                tuning.report.chunkTargetRows /
                    Math.max(1, internalIds.length * SERIES_PER_DEVICE)
            )
        );
    const windows: Array<{from: Date; to: Date}> = [];
    const rangeToMs = new Date(to).getTime();
    for (
        let winFromMs = new Date(from).getTime();
        winFromMs < rangeToMs;
        winFromMs += windowMs
    ) {
        windows.push({
            from: new Date(winFromMs),
            to: new Date(Math.min(winFromMs + windowMs, rangeToMs))
        });
    }
    const windowSqls = windows.map((w) =>
        buildWindowSql(
            energyExport,
            internalIds,
            interval,
            w.from,
            w.to,
            Object.fromEntries(
                Object.entries(idMap).filter(([, externalId]) =>
                    externalId.startsWith('vdev_')
                )
            ),
            gaps
        )
    );

    const ts = Date.now();
    const format = reportCsvArtifactFormat();
    const safeName = await bindReportArtifactOwner(energyExport, {
        name: `interval_per_phase_${granularity}_${ts}`,
        sender,
        extension: format
    });
    const filename = `${safeName}.${format}`;
    const filePath = path.join(UPLOADS_DIR, filename);

    let rowCount = 0;
    let meta: CsvMeta & {rows?: number};
    try {
        const res = await energyExport.streamFormattedReportToGzip({
            filePath,
            headerCols: HEADER_COLS,
            windowSqls,
            workMemMb: tuning.report.queryWorkMemMb,
            onProgress: async (rows, bytes) => {
                rowCount = rows;
                await reportWritingProgress(context, {
                    rowsWritten: rows,
                    bytesWritten: bytes
                });
                await context?.throwIfCancelled();
            }
        });
        rowCount = res.rowsWritten;
        meta = {
            id: safeName,
            file: `uploads/reports/${filename}`,
            name: safeName,
            generated: new Date().toISOString(),
            size: res.bytesWritten,
            devices: shellyIDs,
            originalDeviceCount: scope.originalDeviceCount,
            droppedDeviceCount: scope.droppedDeviceCount,
            droppedShellyIDs: scope.droppedShellyIDs,
            report_type: 'interval_per_phase',
            granularity,
            per_device: true,
            from,
            to
        } as CsvMeta & {rows?: number};
    } catch (error) {
        await fs.unlink(filePath).catch(() => {});
        throw error;
    }

    meta.rows = rowCount;
    await writeReportGeneratedAudit(sender, {
        reportType: 'interval_per_phase',
        rows: rowCount,
        meta,
        generateStart
    });
    await enterReportPhase(context, 'ready', {
        rowsWritten: rowCount,
        bytesWritten: meta.size
    });
    return meta;
}
