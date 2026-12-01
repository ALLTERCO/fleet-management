import type {PendingAdmissionRow} from '../types/deviceConnectionPendingAdmissionRepo.types';

// A DB on the pre-SETOF function returns an all-NULL row on miss; a live row has shelly_id
export function liveRowOrNull(
    rows: ReadonlyArray<PendingAdmissionRow>
): PendingAdmissionRow | null {
    const row = rows[0];
    if (!row) return null;
    if (row.shelly_id === null || row.shelly_id === undefined) return null;
    return row;
}
