import {readObject, readString} from './rowReaders';

export function readInterval(record: Record<string, unknown>) {
    return {
        start: readDate(record.startsAt ?? record.startAt ?? record.from),
        end: readDate(record.endsAt ?? record.endAt ?? record.until)
    };
}

// A start with no end never expires; new policy writes refuse it.
export function isOpenEndedInterval(entry: unknown): boolean {
    const {start, end} = readInterval(readObject(entry));
    return start !== null && end === null;
}

function readDate(value: unknown): Date | null {
    const text = readString(value);
    if (!text) return null;
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
}
