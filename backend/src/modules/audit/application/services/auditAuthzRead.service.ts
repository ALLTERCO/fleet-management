import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';

import {AuthzAuditReads} from '../types/audit.interfaces';

import type {
    AuthzAuditEntry,
    AuthzAuditListParams
} from '@contracts/authz_audit';

interface AuthzAuditFilters {
    p_tenant_id: string;
    p_from: string | null;
    p_to: string | null;
    p_actor_id: string | null;
    p_action: string | null;
    p_target_type: string | null;
    p_target_id: string | null;
}

function filterParams(
    orgId: string,
    p: AuthzAuditListParams
): AuthzAuditFilters {
    return {
        p_tenant_id: orgId,
        p_from: p.from ?? null,
        p_to: p.to ?? null,
        p_actor_id: p.actorId ?? null,
        p_action: p.action ?? null,
        p_target_type: p.targetType ?? null,
        p_target_id: p.targetId ?? null
    };
}

/** Read-only queries over organization.authz_audit. */
@Injectable()
export class AuthzAuditReadService implements AuthzAuditReads {
    public async page(
        organizationId: string,
        params: AuthzAuditListParams,
        limit: number,
        offset: number
    ): Promise<{rows: AuthzAuditEntry[]; total: number}> {
        const filters = filterParams(organizationId, params);

        const countResult = await callMethod(
            'organization.fn_authz_audit_count',
            filters
        );
        // BIGINT comes back as string from node-postgres by default;
        // parse it. Safe up to 2^53 audit rows, which is way past any
        // realistic retention horizon.
        const raw = (
            countResult?.rows?.[0] as
                | {fn_authz_audit_count?: number | string}
                | undefined
        )?.fn_authz_audit_count;
        const total = typeof raw === 'string' ? Number(raw) : (raw ?? 0);

        const pageResult = await callMethod(
            'organization.fn_authz_audit_query',
            {...filters, p_limit: limit, p_offset: offset}
        );
        const rows = (pageResult?.rows ?? []) as AuthzAuditEntry[];
        return {rows, total};
    }
}
