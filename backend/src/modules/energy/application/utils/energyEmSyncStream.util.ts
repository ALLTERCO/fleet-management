import type {EmSyncBlock} from '../types/energyEmSyncCoalescer.types';

// Lossless hard cap: at capacity the append is refused and nothing buffered is trimmed
export function isEmSyncSaturated(used: number, cap: number): boolean {
    return cap > 0 && used >= cap;
}

export function isValidEmSyncCursor(cursor: EmSyncBlock['cursor']): boolean {
    return (
        Number.isSafeInteger(cursor.device) &&
        cursor.device > 0 &&
        Number.isSafeInteger(cursor.channel) &&
        cursor.channel >= 0 &&
        Number.isSafeInteger(cursor.created) &&
        cursor.created >= 0
    );
}
