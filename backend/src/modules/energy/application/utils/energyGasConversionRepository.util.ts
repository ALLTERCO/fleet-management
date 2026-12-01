import type {GasConversionPage} from '../types/energyGasConversionRepository.types';

export function pageFromRows<T>(
    rows: unknown[],
    limit: number,
    map: (raw: unknown) => T
): GasConversionPage<T> {
    const hasNext = rows.length > limit;
    const items = rows.slice(0, limit).map(map);
    const last = items.at(-1) as {id?: number} | undefined;
    return {
        items,
        nextBeforeId: hasNext && last?.id ? last.id : null
    };
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The gas reads return dates as text (20160); a Date here would carry a time zone.
export function dateString(value: unknown): string {
    if (typeof value === 'string' && CALENDAR_DATE.test(value)) return value;
    throw new Error(
        `Expected a YYYY-MM-DD calendar date, got ${String(value)}`
    );
}

export function dateTimeString(value: unknown): string {
    return value instanceof Date ? value.toISOString() : String(value);
}

export function nullableNumber(value: unknown): number | null {
    return value == null ? null : Number(value);
}
