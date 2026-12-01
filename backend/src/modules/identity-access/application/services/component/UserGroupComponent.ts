import {Injectable} from '@nestjs/common';

import * as store from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {translatePgError} from '../../../../../platform/rpc/types/dbErrors';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {
    USER_GROUP_DESCRIBE,
    type UserGroupResponse,
    type UserGroupRow
} from '../../../../../types/api/user_group';
import {
    UserGroupAddMembersParamsSchemaDto,
    UserGroupCreateParamsSchemaDto,
    UserGroupDeleteParamsSchemaDto,
    UserGroupGetParamsSchemaDto,
    UserGroupListMembersParamsSchemaDto,
    UserGroupListParamsSchemaDto,
    UserGroupRemoveMembersParamsSchemaDto,
    UserGroupUpdateParamsSchemaDto
} from '../../../../../types/api/user_group.params.dto';
import {readyAuthzAuditWriter} from '../../utils/authz/audit';
import {identityDirectory} from '../../utils/identity';
import {loadAuthzConfig} from '../authz/config';
import {invalidateAuthzTenant} from '../authz/runtime';
import {withActiveTenantAdmins} from '../authz/tenantAdminGuard';
import * as accessEvents from '../ports/accessEvents.slot';
import {ensureZitadelManagement} from '../user/validation';
import {canManageAuthz, canReadPolicies} from './authzPermissions';

import type {Caller} from '../../../../../platform/rpc/Caller';

interface Config {
    enable: boolean;
}

async function callGroupRows<T>(
    fn: string,
    params: Record<string, unknown>
): Promise<T[]> {
    const result = await store.callMethod(fn, params);
    return (result?.rows ?? []) as T[];
}

async function assertGroupExists(
    groupId: string,
    tenantId: string
): Promise<void> {
    const result = await store.callMethod('organization.fn_user_group_exists', {
        p_id: groupId,
        p_tenant_id: tenantId
    });
    const exists =
        (result?.rows?.[0] as {fn_user_group_exists?: boolean} | undefined)
            ?.fn_user_group_exists === true;
    if (!exists) throw RpcError.NotFound('user_group');
}

// FM-owned user-grouping for permission inheritance. Distinct from the existing
// device-group component (model/component/GroupComponent.ts) which groups
// devices for organizational purposes.
@Injectable()
export default class UserGroupComponent extends Component<Config> {
    constructor() {
        super('user_group', {viewer_visible: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe() {
        return USER_GROUP_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose('List', {params: UserGroupListParamsSchemaDto})
    @Component.CheckPermissions(canReadPolicies)
    async list(_params: UserGroupListParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const rows = await callGroupRows<UserGroupResponse>(
            'organization.fn_user_group_list',
            {p_tenant_id: orgId}
        );
        return buildListResponse(rows, rows.length, rows.length, 0);
    }

    @Component.NoAudit
    @Component.Expose('Get', {params: UserGroupGetParamsSchemaDto})
    @Component.CheckPermissions(canReadPolicies)
    async get(p: UserGroupGetParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const rows = await callGroupRows<UserGroupResponse>(
            'organization.fn_user_group_get',
            {p_id: p.id, p_tenant_id: orgId}
        );
        if (rows.length === 0) throw RpcError.NotFound('user_group');
        return rows[0];
    }

    @Component.Expose('Create', {params: UserGroupCreateParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async create(p: UserGroupCreateParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        if (p.parentGroupId) {
            await this.assertParentInTenant(p.parentGroupId, orgId);
        }
        const rows = await callGroupRows<UserGroupRow>(
            'organization.fn_user_group_create',
            {
                p_tenant_id: orgId,
                p_name: p.name,
                p_description: p.description ?? null,
                p_parent_group_id: p.parentGroupId ?? null
            }
        );
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writeUserGroupEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'create',
            userGroupId: rows[0].id,
            name: p.name,
            parentGroupId: p.parentGroupId ?? null
        });
        accessEvents.emitUserGroupCreated(rows[0].id, rows[0].name, orgId);
        return {...rows[0], member_count: 0};
    }

    @Component.Expose('Update', {params: UserGroupUpdateParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async update(p: UserGroupUpdateParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const reparenting = Object.hasOwn(p, 'parentGroupId');
        if (reparenting && p.parentGroupId) {
            if (p.parentGroupId === p.id) {
                throw RpcError.InvalidParams(
                    'parentGroupId cannot be the group itself'
                );
            }
            await this.assertParentInTenant(p.parentGroupId, orgId);
            await this.assertNoCycle(p.id, p.parentGroupId, orgId);
        }
        const clearDescription =
            Object.hasOwn(p, 'description') && p.description === null;
        // A move can take inherited admin rights from the group's members.
        const rows = await withActiveTenantAdmins(orgId, (activeAdminIds) =>
            callGroupRows<UserGroupRow>('organization.fn_user_group_update', {
                p_id: p.id,
                p_tenant_id: orgId,
                p_name: p.name ?? null,
                p_description: clearDescription
                    ? null
                    : (p.description ?? null),
                p_parent_group_id: p.parentGroupId ?? null,
                p_reparent: reparenting,
                p_clear_description: clearDescription,
                p_active_admin_ids: activeAdminIds
            })
        );
        if (rows.length === 0) throw RpcError.NotFound('user_group');
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writeUserGroupEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'update',
            userGroupId: rows[0].id,
            name: p.name,
            description: p.description,
            parentGroupId: reparenting ? (p.parentGroupId ?? null) : undefined
        });
        accessEvents.emitUserGroupUpdated(rows[0].id, rows[0].name, orgId);
        return rows[0];
    }

    private async assertParentInTenant(
        parentId: string,
        tenantId: string
    ): Promise<void> {
        try {
            await assertGroupExists(parentId, tenantId);
        } catch (err) {
            if (err instanceof RpcError) {
                throw RpcError.NotFound('parent user_group');
            }
            throw err;
        }
    }

    // Reject moves where new parent is a descendant. Bounded by FM_AUTHZ_GROUP_DEPTH_MAX.
    private async assertNoCycle(
        groupId: string,
        newParentId: string,
        tenantId: string
    ): Promise<void> {
        const depthMax = loadAuthzConfig().groupDepthMax;
        const result = await store.callMethod(
            'organization.fn_user_group_is_descendant',
            {
                p_group_id: groupId,
                p_tenant_id: tenantId,
                p_new_parent_id: newParentId,
                p_depth_max: depthMax
            }
        );
        const isDescendant =
            (
                result?.rows?.[0] as
                    | {fn_user_group_is_descendant?: boolean}
                    | undefined
            )?.fn_user_group_is_descendant === true;
        if (isDescendant) {
            throw RpcError.InvalidParams(
                'parentGroupId would create a cycle (new parent is a descendant)'
            );
        }
    }

    @Component.Expose('Delete', {params: UserGroupDeleteParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async delete(p: UserGroupDeleteParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        // Deleting a group below an admin group takes its members' inherited rights.
        const result = await withActiveTenantAdmins(orgId, (activeAdminIds) =>
            store.callMethod('organization.fn_user_group_delete_safe', {
                p_id: p.id,
                p_tenant_id: orgId,
                p_active_admin_ids: activeAdminIds
            })
        );
        const summary = (result?.rows?.[0] as
            | {ref_count: number; deleted_count: number}
            | undefined) ?? {ref_count: 0, deleted_count: 0};
        if (summary.ref_count > 0) {
            throw RpcError.InvalidParams(
                `user_group has ${summary.ref_count} assignment(s); detach them first`
            );
        }
        if (summary.deleted_count === 0) {
            throw RpcError.NotFound('user_group');
        }
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writeUserGroupEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'delete',
            userGroupId: p.id
        });
        accessEvents.emitUserGroupDeleted(p.id, orgId);
        return {success: true};
    }

    @Component.NoAudit
    @Component.Expose('ListMembers', {
        params: UserGroupListMembersParamsSchemaDto
    })
    @Component.CheckPermissions(canReadPolicies)
    async listMembers(p: UserGroupListMembersParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        await assertGroupExists(p.id, orgId);
        const result = await store.callMethod(
            'organization.fn_user_group_list_members',
            {p_group_id: p.id}
        );
        const rows = (result?.rows ?? []) as Array<{
            user_id: string;
            added_at: string;
            added_by: string;
        }>;
        return buildListResponse(rows, rows.length, rows.length, 0);
    }

    @Component.Expose('AddMembers', {
        params: UserGroupAddMembersParamsSchemaDto
    })
    @Component.CheckPermissions(canManageAuthz)
    async addMembers(p: UserGroupAddMembersParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();
        await assertGroupExists(p.id, orgId);
        const requested = Array.from(new Set(p.userIds));
        // ensureZitadelManagement before the per-uid Zitadel check so the
        // DEV/misconfigured fail-open path (userBelongsToTenant returns
        // true unconditionally when !isConfigured) can't be used to add
        // arbitrary foreign userIds.
        ensureZitadelManagement();
        // Each user must belong to this tenant on the Zitadel side.
        // Without this, a tenant admin can add a foreign Zitadel userId
        // to a local group; group membership then satisfies
        // userHasPresenceInTenant downstream, faking tenant presence
        // for PAT creation and persona assignment.
        for (const uid of requested) {
            const belongs = await identityDirectory.userBelongsToTenant({
                userId: uid,
                tenantId: orgId
            });
            if (!belongs) {
                throw RpcError.NotFound(
                    `user ${uid} is not a member of this tenant`
                );
            }
        }
        const result = await store.callMethod(
            'organization.fn_user_group_add_members',
            {p_group_id: p.id, p_user_ids: requested, p_added_by: actorId}
        );
        const rows = (result?.rows ?? []) as Array<{user_id: string}>;
        const added = rows.map((r) => r.user_id);
        const addedSet = new Set(added);
        const alreadyMember = requested.filter((u) => !addedSet.has(u));
        if (added.length > 0) {
            await invalidateAuthzTenant(orgId);
            await readyAuthzAuditWriter().writeUserGroupEvent({
                tenantId: orgId,
                actorId,
                operation: 'add_members',
                userGroupId: p.id,
                added
            });
            accessEvents.emitUserGroupMembersAdded(p.id, added, orgId);
        }
        return {added, alreadyMember};
    }

    @Component.Expose('RemoveMembers', {
        params: UserGroupRemoveMembersParamsSchemaDto
    })
    @Component.CheckPermissions(canManageAuthz)
    async removeMembers(
        p: UserGroupRemoveMembersParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username ?? 'unknown';
        await assertGroupExists(p.id, orgId);
        const requested = Array.from(new Set(p.userIds));
        // The function names a refused last-admin removal by its domain kind.
        const result = await withActiveTenantAdmins(orgId, (activeAdminIds) =>
            store.callMethod('organization.fn_user_group_remove_members', {
                p_group_id: p.id,
                p_user_ids: requested,
                p_active_admin_ids: activeAdminIds
            })
        ).catch((error: unknown) => {
            throw translatePgError(error, 'user group remove members');
        });
        const rows = (result?.rows ?? []) as Array<{user_id: string}>;
        const removed = rows.map((r) => r.user_id);
        const removedSet = new Set(removed);
        const notMember = requested.filter((u) => !removedSet.has(u));
        if (removed.length > 0) {
            await invalidateAuthzTenant(orgId);
            await readyAuthzAuditWriter().writeUserGroupEvent({
                tenantId: orgId,
                actorId,
                operation: 'remove_members',
                userGroupId: p.id,
                removed
            });
            accessEvents.emitUserGroupMembersRemoved(p.id, removed, orgId);
        }
        return {removed, notMember};
    }

    protected override getDefaultConfig(): Config {
        return {enable: true};
    }
}
