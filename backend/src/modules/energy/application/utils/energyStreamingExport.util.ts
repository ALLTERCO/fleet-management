import {CSV_FORMULA_TRIGGERS} from '@contracts/csv';

import type {ExportGapSpec} from '../types/energyStreamingExport.types';
import type {StatsTagAggregation} from '../types/energyTagAggregation.types';

export function safeInt(n: number): number {
    if (!Number.isInteger(n)) throw new Error(`unsafe device id: ${n}`);
    return n;
}

export function safeTag(tag: string): string {
    if (!/^[a-z0-9_]+$/.test(tag)) throw new Error(`unsafe tag: ${tag}`);
    return tag;
}

export function tagListSql(tags: Iterable<string>): string {
    return [...tags]
        .map(safeTag)
        .map((tag) => `'${tag}'`)
        .join(',');
}

export function safeColumn(column: string): string {
    if (!/^[A-Za-z][A-Za-z0-9_ ()%./-]{0,127}$/.test(column)) {
        throw new Error(`unsafe export column: ${column}`);
    }
    return column;
}

// Injection guard for inlined commodity/source literals: lowercase letters and underscore
export function safeFilter(value: string): string {
    if (!/^[a-z_]+$/.test(value)) throw new Error(`unsafe filter: ${value}`);
    return value;
}

export function safeBoundSql(ms: number): string {
    if (ms === Number.NEGATIVE_INFINITY) return `'-infinity'::timestamptz`;
    if (ms === Number.POSITIVE_INFINITY) return `'infinity'::timestamptz`;
    if (!Number.isFinite(ms)) throw new Error('unsafe gap bound');
    return `'${new Date(ms).toISOString()}'::timestamptz`;
}

export function gapReadSql(
    ids: readonly number[],
    from: Date,
    to: Date
): string {
    return (
        `device_em.fn_em_incomplete_ranges_v2(ARRAY[${ids.map(safeInt).join(',')}]::integer[], ` +
        `${safeBoundSql(from.getTime())}, ${safeBoundSql(to.getTime())}, NULL::integer) r`
    );
}

// Scope devices read their own gaps; a source outside the scope reads only through its generations.
export function ownGapIds(
    spec: ExportGapSpec,
    scopeIds: readonly number[]
): number[] {
    const tracked = new Set(spec.trackedDevices);
    return scopeIds.filter((id) => tracked.has(id));
}

export function hasGapReads(
    spec: ExportGapSpec,
    scopeIds: readonly number[]
): boolean {
    return ownGapIds(spec, scopeIds).length > 0 || spec.generations.length > 0;
}

function safeVirtualDeviceAlias(alias: string): string {
    if (!/^vdev_[A-Za-z0-9_-]+$/.test(alias)) {
        throw new Error(`unsafe custom-device alias: ${alias}`);
    }
    return alias;
}

/** SQL CASE used by COPY report paths to hide bound physical identities. */
export function virtualDeviceAliasSql(
    deviceExpression: string,
    aliases: Readonly<Record<number, string>> | undefined
): string {
    const entries = Object.entries(aliases ?? {});
    if (entries.length === 0) return 'NULL';
    const branches = entries.map(([rawId, rawAlias]) => {
        const id = safeInt(Number(rawId));
        const alias = safeVirtualDeviceAlias(rawAlias);
        return `WHEN ${id} THEN '${alias}'`;
    });
    return `CASE ${deviceExpression} ${branches.join(' ')} ELSE NULL END`;
}

/** Wrap a validated SELECT as a COPY TO STDOUT statement. */
export function toCopyStatement(selectSql: string): string {
    return `COPY (${selectSql}) TO STDOUT WITH (FORMAT csv, HEADER true)`;
}

/** Wrap a SELECT as headerless COPY; the fast path writes one header for the whole file */
export function toCopyStatementNoHeader(selectSql: string): string {
    return `COPY (${selectSql}) TO STDOUT WITH (FORMAT csv)`;
}

// SQL-side CSV formula-injection guard (CWE-1236) for COPY cells JS escaping never sees
const FORMULA_TRIGGERS_SQL = Array.from(
    CSV_FORMULA_TRIGGERS,
    (c) => `chr(${c.codePointAt(0)})`
).join(', ');

export function csvFormulaEscapeSql(expr: string): string {
    return (
        `CASE WHEN left((${expr}), 1) ` +
        `IN (${FORMULA_TRIGGERS_SQL}) ` +
        `THEN '''' || (${expr}) ELSE (${expr}) END`
    );
}

export const FORMATTED_AGGREGATES: Readonly<
    Record<StatsTagAggregation, (filter: string) => string>
> = {
    sum: (filter) => `sum(s.sum_val) ${filter}`,
    min: (filter) => `min(s.min_val) ${filter}`,
    max: (filter) => `max(s.max_val) ${filter}`,
    mean: (filter) =>
        `(sum(s.sum_val) ${filter}) / NULLIF(sum(s.sample_count) ${filter}, 0)`
};
