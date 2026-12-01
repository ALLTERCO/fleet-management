import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    isOpenEndedInterval,
    readInterval
} from '../../utils/notification/intervalEntry';
import {readObject} from '../../utils/notification/rowReaders';

const DAY_MS = 86_400_000;

export const SILENCE_ERROR_CODES = {
    SilenceTooLong: 'SilenceTooLong',
    MuteNeedsEnd: 'MuteNeedsEnd'
} as const;

// Write-side cap only: silences already stored keep working until they end.
export function assertSilenceWithinMax(
    untilMs: number,
    nowMs: number,
    maxDays: number,
    field = 'until'
): void {
    if (untilMs - nowMs <= maxDays * DAY_MS) return;
    throw RpcError.InvalidParams(`${field} is more than ${maxDays} days away`, [
        {
            field,
            error: `at most ${maxDays} days`,
            code: SILENCE_ERROR_CODES.SilenceTooLong
        }
    ]);
}

// Same entry whatever the key order, so a re-saved policy is not read as new.
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
}

function isNewOpenEnded(entry: unknown, known: ReadonlySet<string>): boolean {
    return isOpenEndedInterval(entry) && !known.has(canonical(entry));
}

// Entries the policy already stores stay as they are, so editing other fields still works.
export function assertNoNewOpenEndedMutes(
    field: 'muteWindows' | 'runtimeSilences',
    next: readonly unknown[],
    stored: readonly unknown[]
): void {
    const known = new Set(stored.map(canonical));
    if (!next.some((entry) => isNewOpenEnded(entry, known))) return;
    throw RpcError.InvalidParams(`${field} entries need an end`, [
        {
            field,
            error: 'a start needs an end',
            code: SILENCE_ERROR_CODES.MuteNeedsEnd
        }
    ]);
}

// Same cap as Instance.Silence for entries the policy does not store yet.
export function assertNewMutesWithinMax(
    field: 'muteWindows' | 'runtimeSilences',
    next: readonly unknown[],
    stored: readonly unknown[],
    maxDays: number
): void {
    const known = new Set(stored.map(canonical));
    const nowMs = Date.now();
    for (const entry of next) {
        if (known.has(canonical(entry))) continue;
        const end = readInterval(readObject(entry)).end;
        if (end) assertSilenceWithinMax(end.getTime(), nowMs, maxDays, field);
    }
}

// Import keeps the data: a new start-only entry gets an end at the cap instead of being refused.
export function addEndToNewOpenEndedMutes(
    next: readonly unknown[],
    stored: readonly unknown[],
    maxDays: number
): {entries: unknown[]; converted: number[]} {
    const known = new Set(stored.map(canonical));
    const converted: number[] = [];
    const entries = next.map((entry, index) => {
        if (!isNewOpenEnded(entry, known)) return entry;
        const start = readInterval(readObject(entry)).start as Date;
        converted.push(index);
        return {
            ...readObject(entry),
            endsAt: new Date(start.getTime() + maxDays * DAY_MS).toISOString()
        };
    });
    return {entries, converted};
}
