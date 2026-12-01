// Expand a push target into shellyIDs scoped to the tenant.

import {queryRows} from '@platform/database/PostgresProvider';

import type {CertificatePushTargetSummary} from '@contracts/certificate';

export async function resolvePushTargetDevices(
    tenantId: string,
    target: CertificatePushTargetSummary
): Promise<string[]> {
    const out = new Set<string>();
    if (target.deviceIds?.length) {
        const rows = await queryRows<{id: string}>(
            `SELECT external_id AS id
               FROM device.list
              WHERE organization_id = $1
                AND external_id = ANY($2::text[])`,
            [tenantId, target.deviceIds]
        );
        for (const r of rows) out.add(r.id);
    }
    if (target.groupIds?.length) {
        const rows = await queryRows<{id: string}>(
            `SELECT DISTINCT d.external_id AS id
               FROM organization.group_members gm
               JOIN device.list d
                 ON d.id = gm.device_id
                AND d.organization_id = gm.organization_id
              WHERE gm.organization_id = $1
                AND gm.subject_type = 'device'
                AND gm.group_id = ANY($2::int[])`,
            [tenantId, target.groupIds]
        );
        for (const r of rows) out.add(r.id);
    }
    if (target.tagKeys?.length) {
        const rows = await queryRows<{id: string}>(
            `SELECT DISTINCT d.external_id AS id
               FROM organization.tag_assignments ta
               JOIN organization.tags t ON t.id = ta.tag_id
               JOIN device.list d
                 ON d.id = ta.device_id
                AND d.organization_id = t.organization_id
              WHERE ta.subject_type = 'device'
                AND t.organization_id = $1
                AND t.key = ANY($2::text[])`,
            [tenantId, target.tagKeys]
        );
        for (const r of rows) out.add(r.id);
    }
    return Array.from(out);
}
