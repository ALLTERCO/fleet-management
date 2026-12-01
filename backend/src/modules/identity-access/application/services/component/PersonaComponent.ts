import {Injectable} from '@nestjs/common';

import * as store from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {
    authzGrantIsHighRisk,
    authzScopeTypesForPersona
} from '../../../../../types/api/authzCatalog';
import {
    PERSONA_DESCRIBE,
    type PersonaResponse,
    type PersonaStatement
} from '../../../../../types/api/persona';
import {
    PersonaCreateParamsSchemaDto,
    PersonaDeleteParamsSchemaDto,
    PersonaGetParamsSchemaDto,
    PersonaListParamsSchemaDto,
    PersonaUpdateParamsSchemaDto
} from '../../../../../types/api/persona.params.dto';
import {readyAuthzAuditWriter} from '../../utils/authz/audit';
import {findUnknownPolicyNames} from '../authz/actionMap';
import {invalidateAuthzTenant} from '../authz/runtime';
import * as accessEvents from '../ports/accessEvents.slot';
import {canManageAuthz, canReadPolicies} from './authzPermissions';

import type {Caller} from '../../../../../platform/rpc/Caller';

interface Config {
    enable: boolean;
}

// One place to enrich persona rows, so List/Get/Create/Update cannot drift.
async function callPersonaRows(
    fn: string,
    params: Record<string, unknown>
): Promise<PersonaResponse[]> {
    const result = await store.callMethod(fn, params);
    const rows = (result?.rows ?? []) as PersonaResponse[];
    return rows.map((row) => ({
        ...row,
        scope_types: authzScopeTypesForPersona(row.key, row.is_system_managed),
        tenant_wide_grant_needs_reason: authzGrantIsHighRisk(row.key, true)
    }));
}

// A typo in a Deny silently weakens policy, so unknown names are refused at save.
function assertKnownPolicyNames(statements: PersonaStatement[]): void {
    const {actions, resourceTypes} = findUnknownPolicyNames(statements);
    if (actions.length === 0 && resourceTypes.length === 0) return;
    const parts: string[] = [];
    if (actions.length) parts.push(`unknown actions: ${actions.join(', ')}`);
    if (resourceTypes.length)
        parts.push(`unknown resource types: ${resourceTypes.join(', ')}`);
    throw RpcError.InvalidParams(
        `${parts.join('; ')}. Device create, update and delete are one action: device:write.`
    );
}

@Injectable()
export default class PersonaComponent extends Component<Config> {
    constructor() {
        super('persona', {viewer_visible: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe() {
        return PERSONA_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose('List', {params: PersonaListParamsSchemaDto})
    @Component.CheckPermissions(canReadPolicies)
    async list(p: PersonaListParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const rows = await callPersonaRows('organization.fn_persona_list', {
            p_tenant_id: orgId,
            p_include_system: p?.includeSystem ?? true
        });
        return buildListResponse(rows, rows.length, rows.length, 0);
    }

    @Component.NoAudit
    @Component.Expose('Get', {params: PersonaGetParamsSchemaDto})
    @Component.CheckPermissions(canReadPolicies)
    async get(p: PersonaGetParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const rows = await callPersonaRows('organization.fn_persona_get', {
            p_id: p.id,
            p_tenant_id: orgId
        });
        if (rows.length === 0) throw RpcError.NotFound('persona');
        return rows[0];
    }

    @Component.Expose('Create', {params: PersonaCreateParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async create(p: PersonaCreateParamsSchemaDto, sender: Caller) {
        assertKnownPolicyNames(p.statements);
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username ?? 'unknown';
        const rows = await callPersonaRows('organization.fn_persona_create', {
            p_tenant_id: orgId,
            p_key: p.key,
            p_name: p.name,
            p_description: p.description ?? null,
            p_statements: JSON.stringify(p.statements)
        });
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writePersonaEvent({
            tenantId: orgId,
            actorId,
            operation: 'create',
            personaId: rows[0].id,
            key: p.key,
            name: p.name
        });
        accessEvents.emitPersonaCreated(rows[0].id, rows[0].name, orgId);
        return rows[0];
    }

    @Component.Expose('Update', {params: PersonaUpdateParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async update(p: PersonaUpdateParamsSchemaDto, sender: Caller) {
        if (p.statements) assertKnownPolicyNames(p.statements);
        const orgId = requireOrganizationId(sender);

        // First confirm existence + system-managed status; fn_persona_update
        // skips the row silently if it's system-managed, so we'd otherwise
        // surface a misleading NotFound.
        const existing = await store.callMethod(
            'organization.fn_persona_check_attachable',
            {p_persona_id: p.id, p_tenant_id: orgId}
        );
        const existingRow = existing?.rows?.[0] as
            | {is_system_managed?: boolean}
            | undefined;
        if (!existingRow) throw RpcError.NotFound('persona');
        if (existingRow.is_system_managed) {
            throw RpcError.InvalidParams('cannot edit system-managed persona');
        }

        const clearDescription =
            Object.hasOwn(p, 'description') && p.description === null;
        const rows = await callPersonaRows('organization.fn_persona_update', {
            p_id: p.id,
            p_tenant_id: orgId,
            p_name: p.name ?? null,
            p_description: clearDescription ? null : (p.description ?? null),
            p_statements: p.statements ? JSON.stringify(p.statements) : null,
            p_clear_description: clearDescription
        });
        if (rows.length === 0) throw RpcError.NotFound('persona');
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writePersonaEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'update',
            personaId: rows[0].id,
            name: p.name,
            description: p.description,
            statements: p.statements
        });
        accessEvents.emitPersonaUpdated(rows[0].id, rows[0].name, orgId);
        return rows[0];
    }

    @Component.Expose('Delete', {params: PersonaDeleteParamsSchemaDto})
    @Component.CheckPermissions(canManageAuthz)
    async delete(p: PersonaDeleteParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const result = await store.callMethod(
            'organization.fn_persona_delete_safe',
            {p_id: p.id, p_tenant_id: orgId}
        );
        const summary = (result?.rows?.[0] as
            | {ref_count: number; deleted_count: number}
            | undefined) ?? {ref_count: 0, deleted_count: 0};
        if (summary.ref_count > 0) {
            throw RpcError.InvalidParams(
                `persona has ${summary.ref_count} assignment(s); detach them first`
            );
        }
        if (summary.deleted_count === 0) {
            throw RpcError.NotFound(
                'persona (or system-managed — cannot delete)'
            );
        }
        await invalidateAuthzTenant(orgId);
        await readyAuthzAuditWriter().writePersonaEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'delete',
            personaId: p.id
        });
        accessEvents.emitPersonaDeleted(p.id, orgId);
        return {success: true};
    }

    protected override getDefaultConfig(): Config {
        return {enable: true};
    }
}
