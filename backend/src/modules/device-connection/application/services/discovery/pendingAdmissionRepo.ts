import {queryRows} from '@platform/database/PostgresProvider';

import {liveRowOrNull} from '../../utils/deviceConnectionPendingAdmissionRepo.util';

import type {
    PendingAdmissionRow,
    RecordPendingAdmissionInput
} from '../../types/deviceConnectionPendingAdmissionRepo.types';

export async function recordPendingAdmission(
    input: RecordPendingAdmissionInput
): Promise<PendingAdmissionRow> {
    const rows = await queryRows<PendingAdmissionRow>(
        `SELECT * FROM organization.fn_pending_admission_record($1, $2, $3, $4, $5)`,
        [
            input.shellyId,
            input.organizationId,
            input.groupId ?? null,
            input.createdBy,
            input.ttlSeconds
        ]
    );
    const row = rows[0];
    if (!row) throw new Error('fn_pending_admission_record returned no row');
    return row;
}

// Atomic single-winner claim; a stale claim past the grace window is reclaimable.
export async function reservePendingAdmission(
    shellyId: string,
    reserveGraceSeconds: number
): Promise<PendingAdmissionRow | null> {
    const rows = await queryRows<PendingAdmissionRow>(
        `SELECT * FROM organization.fn_pending_admission_reserve($1, $2)`,
        [shellyId, reserveGraceSeconds]
    );
    return liveRowOrNull(rows);
}

// Atomic single-use consume: true if this caller won, false if consumed/expired/other org
export async function finalizePendingAdmission(
    shellyId: string,
    organizationId: string
): Promise<boolean> {
    const rows = await queryRows<PendingAdmissionRow>(
        `SELECT * FROM organization.fn_pending_admission_finalize($1, $2)`,
        [shellyId, organizationId]
    );
    return liveRowOrNull(rows) !== null;
}
