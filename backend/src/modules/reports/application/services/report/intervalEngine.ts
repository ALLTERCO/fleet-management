// Interval report engine — kind=interval branch of Report.Generate. Streams a
// per-device CSV with one column per selected metric/tag (the load profile)
// at the chosen granularity. 2M-row cap enforced via assertReportSafety.
// Streaming generator — one (bucket, device) row open at a time, no full
// materialization. Cost and bill totals live in the energy report, not here.

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import {tuning} from '../../../../../platform/config';
import {bucketUsesRollup} from '../../../../../platform/config/energy';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    type CsvMeta,
    createCsvArtifactWriter,
    UPLOADS_DIR
} from '../../../../../platform/shared/csvExport';
import {resolveReportPeriod} from '../../../../../platform/shared/services/reportPeriod';
import {
    REPORT_GENERATE_PARAMS_SCHEMA,
    type ReportGenerateParams
} from '../../../../../types/api/report';
import {EnergyReportExportFacade} from '../../../../energy/public/facade/energy.reportExport.facade';
import {reportTimezoneFor} from './energyEngineHelpers';
import {
    bucketEndMs,
    exportGapIndex,
    exportRowCompleteness
} from './energyReportCompleteness';
import {
    bindReportArtifactOwner,
    reportCsvArtifactFormat,
    resolveScopeForGenerate,
    validateReportRequest,
    warmReportNameCache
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
import type {FormattedExportColumn} from '../../../../energy/public/types/energy.reportRead.types';

// Per-tag shaping: output column name, raw divisor, decimal precision.
interface TagFormat {
    col: string;
    divisor: number;
    precision: number;
}

// The load-profile export is NOT commodity-filtered: each tag is its own CSV
// column and the pivot keys by domain, so commodities and AC/DC sources can
// never collide or drop. Commodity classification stays the DB single source of
// truth (fn_commodity_for) — deliberately not re-derived here.

// Union the tags of every selected metric, keeping first-seen order and
// each tag's shaping. A tag shared by two metrics maps once.
function tagFormats(
    reportDefs: {
        tags: string[];
        columns: Record<string, string>;
        divisor: number;
        precision: number;
    }[]
): Map<string, TagFormat> {
    const formats = new Map<string, TagFormat>();
    for (const def of reportDefs) {
        for (const tag of def.tags) {
            if (formats.has(tag)) continue;
            formats.set(tag, {
                col: def.columns[tag] || tag,
                divisor: def.divisor,
                precision: def.precision
            });
        }
    }
    return formats;
}

function formattedColumns(
    formats: ReadonlyMap<string, TagFormat>
): FormattedExportColumn[] {
    return [...formats].map(([tag, format]) => ({
        tag,
        column: format.col,
        divisor: format.divisor,
        precision: format.precision
    }));
}

function reportWindows(input: {
    from: Date;
    to: Date;
    granularity: string;
    deviceCount: number;
    seriesCount: number;
}): Array<{from: Date; to: Date}> {
    if (input.granularity === 'month') {
        return [{from: input.from, to: input.to}];
    }
    const bucketMs = bucketSizeMs(input.granularity);
    const bucketsPerWindow = Math.max(
        1,
        Math.floor(
            tuning.report.chunkTargetRows /
                Math.max(1, input.deviceCount * input.seriesCount)
        )
    );
    const windowMs = bucketMs * bucketsPerWindow;
    const windows: Array<{from: Date; to: Date}> = [];
    const rangeEnd = input.to.getTime();
    let windowStart = input.from.getTime();
    while (windowStart < rangeEnd) {
        const alignedStart = Math.floor(windowStart / bucketMs) * bucketMs;
        const windowEnd = Math.min(alignedStart + windowMs, rangeEnd);
        windows.push({
            from: new Date(windowStart),
            to: new Date(Math.max(windowStart + 1, windowEnd))
        });
        windowStart = windowEnd;
    }
    return windows;
}

export async function generateIntervalReport(
    rawParams: unknown,
    sender: Caller,
    context: ReportJobContext | undefined,
    energyExport: EnergyReportExportFacade
) {
    const params = validateOrThrow<ReportGenerateParams>(
        rawParams,
        REPORT_GENERATE_PARAMS_SCHEMA
    );
    const generateStart = Date.now();
    const {metrics, granularity, per_device} = params;
    const {reportDefs, bucket} = validateReportRequest(
        metrics,
        granularity,
        params
    );
    const {from, to} = await resolveIntervalRange(params, sender);
    const {shellyIDs, scope} = await resolveScopeForGenerate(params, sender);
    const resolved = await PostgresProvider.resolveDeviceIds(shellyIDs);
    requireOrganizationId(sender, {
        organizationId: (params as {organizationId?: string}).organizationId
    });
    const {internalIds, idMap} = resolved;
    const deviceAliases = virtualDeviceAliases(idMap);
    if (!internalIds.length) throw RpcError.NotFound('device_ids');

    const formats = tagFormats(reportDefs);
    const tags = [...formats.keys()];
    const allCols = [...formats.values()].map((f) => f.col);
    const safety = {
        deviceCount: internalIds.length,
        from: new Date(from),
        to: new Date(to),
        granularity,
        seriesCount: tags.length
    };
    assertReportSafety(safety);
    if (context) {
        context.estimatedRows = estimateReportRows({
            ...safety,
            // Metric tags are pivoted into columns on one output row.
            seriesCount: 1
        });
    }
    await enterReportPhase(context, 'streaming', {
        estimatedRows: context?.estimatedRows
    });
    await context?.throwIfCancelled();
    const gapSources = await energyExport.readExportGapSources(
        await energyExport.defaultEnergyRepository(),
        sender,
        {
            scope: {internalIds, idMap},
            tags,
            from: new Date(from),
            to: new Date(to)
        }
    );

    const ts = Date.now();
    const perDeviceLabel = per_device !== false ? 'per_device' : 'group';
    const metricLabel = metrics.length === 1 ? metrics[0] : 'interval';
    const format = reportCsvArtifactFormat();
    const safeName = await bindReportArtifactOwner(energyExport, {
        name: `${metricLabel}_${granularity}_${perDeviceLabel}_${ts}`,
        sender,
        extension: format
    });

    if (bucketUsesRollup(bucket) && format === 'csv.gz') {
        const filename = `${safeName}.${format}`;
        const filePath = path.join(UPLOADS_DIR, filename);
        const columns = formattedColumns(formats);
        const windows = reportWindows({
            from: new Date(from),
            to: new Date(to),
            granularity,
            deviceCount: internalIds.length,
            seriesCount: tags.length
        });
        const directQueries = windows.map((window) =>
            energyExport.buildDirectFormattedRollupSql(
                {
                    internalIds,
                    from: window.from,
                    to: window.to,
                    tags,
                    perDevice: per_device !== false,
                    bucket,
                    deviceAliases,
                    gaps: gapSources
                },
                columns
            )
        );
        let rowCount = 0;
        let result: {bytesWritten: number; rowsWritten: number};
        try {
            result = await energyExport.streamFormattedReportToGzip({
                filePath,
                headerCols: directQueries[0]?.headerCols ?? [
                    'bucket',
                    'device',
                    'domain',
                    ...allCols,
                    'complete'
                ],
                windowSqls: directQueries.map((query) => query.sql),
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
        } catch (error) {
            await fs.rm(filePath, {force: true});
            throw error;
        }
        rowCount = result.rowsWritten;
        const meta = {
            id: safeName,
            file: `uploads/reports/${filename}`,
            name: safeName,
            generated: new Date().toISOString(),
            size: result.bytesWritten,
            devices: shellyIDs,
            originalDeviceCount: scope.originalDeviceCount,
            droppedDeviceCount: scope.droppedDeviceCount,
            droppedShellyIDs: scope.droppedShellyIDs,
            metrics,
            granularity,
            per_device: per_device !== false,
            from,
            to,
            rows: rowCount
        } as CsvMeta & {rows?: number};
        await writeReportGeneratedAudit(sender, {
            reportType: metricLabel,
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

    const nameCache = await warmReportNameCache(idMap, per_device);
    const resolveDeviceCell = (deviceInternalId: number | string): string => {
        if (per_device === false) return 'All Devices';
        const iid = Number(deviceInternalId);
        return (
            deviceAliases[iid] ||
            nameCache.get(iid) ||
            idMap[iid] ||
            String(deviceInternalId)
        );
    };

    let rowCount = 0;
    let currentKey: string | null = null;
    let currentRow: Record<string, unknown> | null = null;

    const writer = createCsvArtifactWriter({name: safeName, format});
    const writeReportRow = async (row: Record<string, unknown>) => {
        await writer.write(row);
        rowCount++;
        if (rowCount % tuning.report.streamChunkRows === 0) {
            await reportWritingProgress(context, {
                rowsWritten: rowCount,
                bytesWritten: writer.bytesWritten()
            });
            await context?.throwIfCancelled();
        }
    };

    const gapIndex = exportGapIndex(
        (
            await energyExport.readExportGaps(
                await energyExport.defaultEnergyRepository(),
                {
                    scope: {internalIds, idMap},
                    from: new Date(from),
                    to: new Date(to)
                },
                gapSources
            )
        ).map((gap) => ({
            device: gap.owner,
            from: gap.range.from,
            to: gap.range.to
        }))
    );
    const gapTracking = {untracked: new Set(gapSources.untrackedOwners)};
    // Every row carries the full column set so the CSV header is complete.
    const finalizeRow = async (row: Record<string, unknown>) => {
        for (const col of allCols) if (row[col] === undefined) row[col] = '';
        const startMs = (row.bucket as Date).getTime();
        row.complete = exportRowCompleteness(gapIndex, gapTracking, {
            device: per_device === false ? null : Number(row.device),
            startMs,
            endMs: bucketEndMs(startMs, bucket)
        });
        row.device = resolveDeviceCell(row.device as number | string);
        await writeReportRow(row);
    };

    let meta: CsvMeta & {rows?: number};
    try {
        await energyExport.streamSelectCsvRows(
            energyExport.buildRawExportSql({
                internalIds,
                from: new Date(from),
                to: new Date(to),
                tags,
                perDevice: per_device !== false,
                bucket
            }),
            async (r) => {
                const fmt = formats.get(r.tag);
                if (!fmt) return;
                const value = +(Number(r.agg_value) / fmt.divisor).toFixed(
                    fmt.precision
                );
                const bucketDate = new Date(r.bucket);
                // Key by domain too: a device can carry the same tag under two
                // domains (e.g. AC + DC power), and a mixed-commodity report is
                // unfiltered — keying bucket::device only would overwrite one.
                const key = `${bucketDate.toISOString()}::${r.device}::${r.domain}`;
                if (key !== currentKey) {
                    if (currentRow) await finalizeRow(currentRow);
                    currentRow = {
                        bucket: bucketDate,
                        device: String(r.device),
                        domain: r.domain
                    };
                    currentKey = key;
                }
                currentRow![fmt.col] = value;
            }
        );
        if (currentRow) await finalizeRow(currentRow);

        meta = (await writer.close({
            devices: shellyIDs,
            originalDeviceCount: scope.originalDeviceCount,
            droppedDeviceCount: scope.droppedDeviceCount,
            droppedShellyIDs: scope.droppedShellyIDs,
            metrics,
            granularity,
            per_device: per_device !== false,
            from,
            to
        })) as CsvMeta & {rows?: number};
    } catch (error) {
        writer.destroy(error as Error);
        throw error;
    }
    meta.rows = rowCount;
    await writeReportGeneratedAudit(sender, {
        reportType: metricLabel,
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

function virtualDeviceAliases(
    idMap: Readonly<Record<number, string>>
): Record<number, string> {
    return Object.fromEntries(
        Object.entries(idMap).filter(([, externalId]) =>
            externalId.startsWith('vdev_')
        )
    );
}

// Resolve the report window to ISO from/to. A named `period` is resolved in the
// org timezone (one profile read); explicit from/to passes through unchanged.
async function resolveIntervalRange(
    params: ReportGenerateParams,
    sender: Caller
): Promise<{from: string; to: string}> {
    if (!params.period) return {from: params.from, to: params.to};
    const orgId = requireOrganizationId(sender, {
        organizationId: (params as {organizationId?: string}).organizationId
    });
    const timezone = await reportTimezoneFor(orgId, undefined);
    const range = resolveReportPeriod(params.period, new Date(), timezone, {
        billingDay: params.billing_day
    });
    return {from: range.from.toISOString(), to: range.to.toISOString()};
}
