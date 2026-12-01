/** COPY cannot bind parameters, so inlined values pass safe* guards, the injection boundary */

import {createWriteStream} from 'node:fs';
import {type Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';

import {
    bucketUsesRollup,
    ENERGY_TABLE_TAGS,
    VALID_BUCKETS
} from '@platform/config/energy';

import {
    DEVICE_POWER_DOMAIN,
    DEVICE_POWER_TAG_PAIRS,
    devicePowerTags
} from '../../utils/energy/devicePower.utils';
import {
    csvFormulaEscapeSql,
    FORMATTED_AGGREGATES,
    gapReadSql,
    hasGapReads,
    ownGapIds,
    safeBoundSql,
    safeColumn,
    safeFilter,
    safeInt,
    safeTag,
    tagListSql,
    virtualDeviceAliasSql
} from '../../utils/energyStreamingExport.util';
import {
    statsTagAggregation,
    tagAggregationCaseSql
} from '../energyTagAggregation';

import type {
    ExportGapSpec,
    ExportQueryParams,
    FormattedExportColumn,
    FormattedExportMetric,
    GzipFileOptions,
    GzipFileProgress
} from '../../types/energyStreamingExport.types';

function safeBucket(bucket: string): string {
    if (!VALID_BUCKETS.has(bucket)) throw new Error(`unsafe bucket: ${bucket}`);
    return bucket;
}

/** Open gaps as a CTE joined in the database so the statement never grows with gap count */
export function exportGapsCteSql(
    spec: ExportGapSpec,
    read: {ids: readonly number[]; from: Date; to: Date}
): string {
    if (!hasGapReads(spec, read.ids)) return '';
    // A missing record lacks every EM field; a counter check stays on its own tag.
    const missing = spec.tags.some((tag) => ENERGY_TABLE_TAGS.has(tag))
        ? 'TRUE'
        : 'FALSE';
    const tagRule =
        `((r.kind = 'missing_records' AND ${missing}) ` +
        `OR (r.kind <> 'missing_records' AND r.tag IN (${tagListSql(spec.tags)})))`;
    const parts: string[] = [];
    const ownIds = ownGapIds(spec, read.ids);
    if (ownIds.length > 0) {
        parts.push(
            `SELECT r.device AS owner, r.range_from, r.range_to ` +
                `FROM ${gapReadSql(ownIds, read.from, read.to)} WHERE ${tagRule}`
        );
    }
    if (spec.generations.length > 0) {
        const values = spec.generations
            .map(
                (g) =>
                    `(${safeInt(g.owner)}::integer, ${safeInt(g.device)}::integer, ` +
                    `${safeInt(g.channel)}::integer, ${safeBoundSql(g.fromMs)}, ` +
                    `${safeBoundSql(g.toMs)})`
            )
            .join(', ');
        const sourceIds = [...new Set(spec.generations.map((g) => g.device))];
        parts.push(
            `SELECT g.owner, GREATEST(r.range_from, g.gen_from), ` +
                `LEAST(r.range_to, g.gen_to) ` +
                `FROM ${gapReadSql(sourceIds, read.from, read.to)} ` +
                `JOIN (VALUES ${values}) g(owner, device, channel, gen_from, gen_to) ` +
                `ON g.device = r.device AND g.channel = r.channel ` +
                `WHERE ${tagRule} AND GREATEST(r.range_from, g.gen_from) < ` +
                `LEAST(r.range_to, g.gen_to)`
        );
    }
    return `WITH fm_gaps AS MATERIALIZED (${parts.join(' UNION ALL ')}) `;
}

/** The CSV "complete" cell: false over a known gap, unknown for untracked data, else true. */
export function exportCompleteSql(
    spec: ExportGapSpec,
    row: {
        bucket: string;
        device: string | null;
        interval: string;
        scopeIds: readonly number[];
    }
): string {
    const untrackedIds = spec.untrackedOwners.map(safeInt);
    const untracked =
        row.device === null
            ? untrackedIds.length > 0
                ? 'TRUE'
                : 'FALSE'
            : untrackedIds.length > 0
              ? `${row.device} IN (${untrackedIds.join(',')})`
              : 'FALSE';
    const gap = hasGapReads(spec, row.scopeIds)
        ? `WHEN EXISTS (SELECT 1 FROM fm_gaps g WHERE ` +
          `${row.device === null ? '' : `g.owner = ${row.device} AND `}` +
          `g.range_from < ${row.bucket} + interval '${safeBucket(row.interval)}' ` +
          `AND g.range_to > ${row.bucket}) THEN 'false' `
        : '';
    return `CASE ${gap}WHEN ${untracked} THEN 'unknown' ELSE 'true' END AS complete`;
}

/** Device-power ladder, routed like Energy.Query; aggregate device 0 is summed per bucket */
function devicePowerRelationSql(
    p: ExportQueryParams,
    tag: string,
    alias: string
): string {
    const ids = p.internalIds.map(safeInt).join(',');
    const functionName = bucketUsesRollup(p.bucket)
        ? 'device_em.fn_device_power_avg'
        : 'device_em.fn_device_power_avg_raw';
    const call =
        `${functionName}(ARRAY[${ids}]::integer[], ` +
        `'${p.from.toISOString()}'::timestamptz, ` +
        `'${p.to.toISOString()}'::timestamptz, ` +
        `'${safeBucket(p.bucket)}', '${safeTag(tag)}', ` +
        `'${safeTag(DEVICE_POWER_TAG_PAIRS[tag])}')`;
    if (p.perDevice) return `${call} ${alias}`;
    return (
        `(SELECT f.bucket, SUM(f.avg_w) AS avg_w FROM ${call} f ` +
        `GROUP BY f.bucket) ${alias}`
    );
}

/** At most one ladder row matches a source row, so the join swaps values, never multiplies */
function devicePowerJoinSql(
    p: ExportQueryParams,
    tags: readonly string[],
    source: string
): string {
    return tags
        .map((tag, index) => {
            const device = p.perDevice
                ? ` AND pw${index}.device = ${source}.device`
                : '';
            return (
                `LEFT JOIN ${devicePowerRelationSql(p, tag, `pw${index}`)} ` +
                `ON pw${index}.bucket = ${source}.bucket${device}`
            );
        })
        .join(' ');
}

/** p_limit = NULL returns every row; the streaming sink bounds memory, not a row cap */
export function buildRawExportSql(p: ExportQueryParams): string {
    const ids = p.internalIds.map(safeInt).join(',');
    const tags = tagListSql(p.tags);
    const bucket = safeBucket(p.bucket);
    const rollup = bucketUsesRollup(bucket);
    const from = `'${p.from.toISOString()}'::timestamptz`;
    const to = `'${p.to.toISOString()}'::timestamptz`;
    // Raw rows follow the rollup's scope and one-row-per-second rule, plus unrolled EM buckets
    const relation = rollup
        ? `device_em.fn_logical_energy_15min_rows(ARRAY[${ids}]::integer[], ` +
          `${from}, ${to}, ARRAY[${tags}]::varchar(30)[])`
        : `device_em.fn_stats_readings(ARRAY[${ids}]::integer[], ${from}, ` +
          `${to}, ARRAY[${tags}]::varchar(30)[], TRUE)`;
    const timestamp = rollup ? 's.bucket' : 's.ts';
    const value = rollup ? 's.sum_val' : 's.val';
    const sampleCount = rollup ? 's.sample_count' : '1';
    const minValue = rollup ? 's.min_val' : 's.val';
    const maxValue = rollup ? 's.max_val' : 's.val';
    const device = p.perDevice ? 's.device' : '0';
    const commodity = p.commodity
        ? ` AND s.commodity = '${safeFilter(p.commodity)}'`
        : '';
    const electricalSource = p.electricalSource
        ? ` AND s.electrical_source IS NOT DISTINCT FROM ` +
          `'${safeFilter(p.electricalSource)}'`
        : '';
    const base =
        `SELECT time_bucket('${bucket}', ${timestamp}) AS bucket, ` +
        `${device} AS device, s.tag, ` +
        `${tagAggregationCaseSql({
            tag: 's.tag',
            sum: `SUM(${value})`,
            min: `MIN(${minValue})`,
            max: `MAX(${maxValue})`,
            mean: `SUM(${value}) / NULLIF(SUM(${sampleCount}), 0)`
        })} AS agg_value, ` +
        `s.domain FROM ${relation} s ` +
        `WHERE ${timestamp} >= ${from} ` +
        `AND ${timestamp} < ${to} ` +
        `AND s.tag IN (${tags})${commodity}${electricalSource} ` +
        `GROUP BY 1, 2, s.tag, s.domain`;
    const ladderTags = devicePowerTags({
        tags: p.tags,
        bucket,
        commodity: p.commodity,
        electricalSource: p.electricalSource
    });
    if (ladderTags.length === 0) {
        return `${base} ORDER BY bucket, device, domain, tag`;
    }
    // Device total replaces per-phase mean on AC-mains rows only; COALESCE keeps unsummed rows
    const swap = ladderTags
        .map(
            (tag, index) =>
                `WHEN b.domain = '${DEVICE_POWER_DOMAIN}' ` +
                `AND b.tag = '${safeTag(tag)}' ` +
                `THEN COALESCE(pw${index}.avg_w, b.agg_value) `
        )
        .join('');
    return (
        `SELECT b.bucket AS bucket, b.device AS device, b.tag AS tag, ` +
        `CASE ${swap}ELSE b.agg_value END AS agg_value, ` +
        `b.domain AS domain FROM (${base}) b ` +
        `${devicePowerJoinSql(p, ladderTags, 'b')} ` +
        `ORDER BY bucket, device, domain, tag`
    );
}

function formattedAggregate(column: FormattedExportColumn): string {
    const tag = safeTag(column.tag);
    const divisor = Number(column.divisor);
    const precision = Number(column.precision);
    if (!Number.isFinite(divisor) || divisor <= 0) {
        throw new Error(`unsafe divisor: ${column.divisor}`);
    }
    if (!Number.isInteger(precision) || precision < 0 || precision > 12) {
        throw new Error(`unsafe precision: ${column.precision}`);
    }
    const filter = `FILTER (WHERE s.tag = '${tag}')`;
    const aggregate = FORMATTED_AGGREGATES[statsTagAggregation(tag)](filter);
    const output = safeColumn(column.column);
    return (
        `round(((${aggregate}) / ${divisor})::numeric, ${precision}) ` +
        `AS "${output}"`
    );
}

/** Final CSV SELECT from the rollup; tag aggregation and pivot in one grouping pass */
export function buildDirectFormattedRollupSql(
    p: ExportQueryParams,
    columns: readonly FormattedExportColumn[]
): {sql: string; headerCols: string[]} {
    if (columns.length === 0) throw new Error('no export columns');
    const ids = p.internalIds.map(safeInt).join(',');
    const bucket = safeBucket(p.bucket);
    const tags = [...new Set(columns.map((column) => safeTag(column.tag)))];
    const tagList = tags.map((tag) => `'${tag}'`).join(',');
    const bucketExpr =
        bucket === '15 minutes'
            ? 's.bucket'
            : `time_bucket('${bucket}', s.bucket)`;
    const deviceExpr = p.perDevice ? 's.device' : '0';
    const valueColumns = columns.map(formattedAggregate);
    const commodityWhere =
        p.commodity === undefined
            ? ''
            : ` AND s.commodity = '${safeFilter(p.commodity)}'`;
    const sourceWhere =
        p.electricalSource === undefined
            ? ''
            : ` AND s.electrical_source IS NOT DISTINCT FROM ` +
              `'${safeFilter(p.electricalSource)}'`;

    const from = `'${p.from.toISOString()}'::timestamptz`;
    const to = `'${p.to.toISOString()}'::timestamptz`;
    const aggregated =
        `SELECT ${bucketExpr} AS bucket, ${deviceExpr} AS device, s.domain, ` +
        `${valueColumns.join(', ')} ` +
        `FROM device_em.fn_logical_energy_15min_rows(ARRAY[${ids}]::integer[], ` +
        `${from}, ${to}, ARRAY[${tagList}]::varchar(30)[]) s ` +
        `WHERE s.bucket >= ${from} AND s.bucket < ${to} ` +
        `AND s.tag IN (${tagList})${commodityWhere}${sourceWhere} ` +
        `GROUP BY 1, 2, s.domain`;
    const bucketLabel =
        `to_char(p.bucket AT TIME ZONE 'UTC', 'Dy Mon DD YYYY HH24:MI:SS')` +
        ` || ' GMT+0000 (Coordinated Universal Time)'`;
    const deviceLabel = p.perDevice
        ? csvFormulaEscapeSql(
              `COALESCE(${virtualDeviceAliasSql('p.device', p.deviceAliases)}, ` +
                  `dl.jdoc->>'name', dl.external_id, p.device::text)`
          )
        : `'All Devices'`;
    const join = p.perDevice
        ? 'LEFT JOIN device.list dl ON dl.id = p.device'
        : '';
    const headerCols = [
        'bucket',
        'device',
        'domain',
        ...columns.map((column) => safeColumn(column.column)),
        ...(p.gaps ? ['complete'] : [])
    ];
    const ladderTags = devicePowerTags({
        tags,
        bucket,
        commodity: p.commodity,
        electricalSource: p.electricalSource
    });
    // Pivot sum/sample_count is a per-phase mean; AC-mains rows take the ladder device total
    const valueCell = (column: FormattedExportColumn): string => {
        const output = safeColumn(column.column);
        const index = ladderTags.indexOf(column.tag);
        if (index < 0) return `p."${output}"`;
        return (
            `CASE WHEN p.domain = '${DEVICE_POWER_DOMAIN}' THEN ` +
            `COALESCE(round((pw${index}.avg_w / ` +
            `${Number(column.divisor)})::numeric, ` +
            `${Number(column.precision)}), p."${output}") ` +
            `ELSE p."${output}" END AS "${output}"`
        );
    };
    const ladderJoin =
        ladderTags.length > 0
            ? ` ${devicePowerJoinSql(p, ladderTags, 'p')}`
            : '';
    const gapsCte = p.gaps
        ? exportGapsCteSql(p.gaps, {ids: p.internalIds, from: p.from, to: p.to})
        : '';
    const sql =
        `${gapsCte}SELECT ${bucketLabel} AS bucket, ${deviceLabel} AS device, ` +
        `p.domain, ` +
        `${columns.map(valueCell).join(', ')}` +
        `${
            p.gaps
                ? `, ${exportCompleteSql(p.gaps, {
                      bucket: 'p.bucket',
                      device: p.perDevice ? 'p.device' : null,
                      interval: bucket,
                      scopeIds: p.internalIds
                  })}`
                : ''
        } ` +
        `FROM (${aggregated}) p ${join}${ladderJoin} ` +
        `ORDER BY p.bucket, p.device, p.domain`;
    return {sql, headerCols};
}

/** Final CSV SELECT per window done in SQL so COPY output goes to gzip with no Node work */
export function buildFormattedExportSql(
    p: ExportQueryParams,
    metric: FormattedExportMetric
): {sql: string; headerCols: string[]} {
    const tags = p.tags.map(safeTag);
    safeBucket(p.bucket);
    const divisor = Number(metric.divisor) || 1;
    const precision = Number.isInteger(metric.precision) ? metric.precision : 3;

    // One pivoted column per metric tag (single-tag reports → one column).
    const valueCols = tags.map((t) => {
        const col = (metric.columns[t] || t).replace(/"/g, '');
        return (
            `round((max(agg_value) FILTER (WHERE tag = '${t}'))::numeric` +
            ` / ${divisor}, ${precision}) AS "${col}"`
        );
    });
    const headerCols = [
        'bucket',
        'device',
        ...tags.map((t) => (metric.columns[t] || t).replace(/"/g, ''))
    ];

    // JS `new Date(bucket).toString()` in a UTC container, reproduced in SQL.
    const bucketLabel =
        `to_char(p.bucket AT TIME ZONE 'UTC', 'Dy Mon DD YYYY HH24:MI:SS')` +
        ` || ' GMT+0000 (Coordinated Universal Time)'`;
    // The per-device label is user-controlled, so escape it; 'All Devices' is a fixed literal.
    const deviceLabel = p.perDevice
        ? csvFormulaEscapeSql(
              `COALESCE(max(dl.jdoc->>'name'), max(dl.external_id), p.device::text)`
          )
        : `'All Devices'`;
    const join = p.perDevice
        ? 'LEFT JOIN device.list dl ON dl.id = p.device'
        : '';

    const sql =
        `SELECT ${bucketLabel} AS bucket, ${deviceLabel} AS device, ` +
        `${valueCols.join(', ')} ` +
        `FROM (${buildRawExportSql(p)}) p ` +
        `${join} GROUP BY p.bucket, p.device ORDER BY p.bucket, p.device`;
    return {sql, headerCols};
}

/** Stream a Readable through gzip into a file; returns the gzipped byte count */
export async function pipeToGzipFile(
    source: Readable,
    filePath: string,
    options: GzipFileOptions = {}
): Promise<number> {
    const sink = createWriteStream(filePath);
    const progress = new ByteProgressTransform(options.onProgress);
    await pipeline(source, createGzip(), progress, sink, {
        signal: options.signal
    });
    return sink.bytesWritten;
}

class ByteProgressTransform extends Transform {
    private bytesWritten = 0;
    private readonly onProgress?: (progress: GzipFileProgress) => void;

    constructor(onProgress?: (progress: GzipFileProgress) => void) {
        super();
        this.onProgress = onProgress;
    }

    override _transform(
        chunk: Buffer,
        _encoding: BufferEncoding,
        callback: (error?: Error | null, data?: Buffer) => void
    ): void {
        this.bytesWritten += chunk.length;
        this.onProgress?.({bytesWritten: this.bytesWritten});
        callback(null, chunk);
    }
}
