// A tenant keeps one admin who can still sign in. The database counts admins
// under its lock; only the identity provider knows who can sign in, so the
// live check runs here, outside any lock, and its result goes in as a list.

import * as store from '../../../../../platform/database/PostgresProvider';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {identityDirectory} from '../../utils/identity';

export interface TenantAdminGuardDeps {
    listTenantAdminUserIds(tenantId: string): Promise<string[]>;
    userAccountActive(userId: string): Promise<boolean>;
}

export async function listTenantAdminUserIds(
    tenantId: string
): Promise<string[]> {
    const result = await store.callMethod(
        'organization.fn_tenant_admin_user_ids',
        {p_tenant_id: tenantId}
    );
    return ((result?.rows ?? []) as Array<{user_id: string}>).map(
        (row) => row.user_id
    );
}

export const defaultTenantAdminGuardDeps: TenantAdminGuardDeps = {
    listTenantAdminUserIds,
    userAccountActive: (userId) => identityDirectory.userAccountActive(userId)
};

// The database names a change that takes rights from an admin, run without the list.
const LIVE_CHECK_DETAIL = 'TenantAdminLiveCheck';

function detailOf(error: unknown): unknown {
    return (error as {detail?: unknown})?.detail;
}

// Every admin is asked, because the caller cannot tell which ones the change
// keeps. A check that throws refuses the change (fail closed).
export async function activeTenantAdminIds(
    tenantId: string,
    deps: TenantAdminGuardDeps
): Promise<string[]> {
    const active: string[] = [];
    for (const userId of await deps.listTenantAdminUserIds(tenantId)) {
        if (await deps.userAccountActive(userId)) active.push(userId);
    }
    return active;
}

// Runs the change first without the list: most changes take rights from no
// admin and need no identity call. When the database asks for it, checks the
// admins live and runs the change again with the ones found active.
export async function withActiveTenantAdmins<T>(
    tenantId: string,
    change: (activeAdminIds: string[] | null) => Promise<T>,
    deps: TenantAdminGuardDeps = defaultTenantAdminGuardDeps
): Promise<T> {
    try {
        return await change(null);
    } catch (error) {
        if (detailOf(error) !== LIVE_CHECK_DETAIL) throw error;
    }
    const activeAdminIds = await activeTenantAdminIds(tenantId, deps);
    try {
        return await change(activeAdminIds);
    } catch (error) {
        // Every caller gets the stable code, also those that do not translate database errors.
        if (detailOf(error) === 'AssignmentLastTenantAdmin') {
            throw RpcError.Domain('AssignmentLastTenantAdmin');
        }
        throw error;
    }
}
