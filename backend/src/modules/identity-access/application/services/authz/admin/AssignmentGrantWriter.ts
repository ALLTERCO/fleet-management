import * as store from '../../../../../../platform/database/PostgresProvider';
import {translatePgError} from '../../../../../../platform/rpc/types/dbErrors';
import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {authzGrantIsHighRisk} from '../../../../../../types/api/authzCatalog';
import {LOGIN_ROLE_MIRROR_CREATED_BY} from '../../../utils/authn/serviceUsernames';
import {readyAuthzAuditWriter} from '../../../utils/authz/audit';
import {
    isExplicitScope,
    SCOPE_NOT_EXPLICIT_MESSAGE
} from '../../../utils/authz/scopeGuard';
import {userIsServiceUser} from '../../user/subjectPrincipal';
import {invalidateAuthzTenant} from '../runtime';
import {withActiveTenantAdmins} from '../tenantAdminGuard';
import {normalizeAssignmentGrantMetadata} from './AssignmentGrantMetadataValidator';
import {
    assertGrantorCanCreateAssignment,
    assertGrantorCanDeleteAssignment
} from './GrantorAuthorityValidator';
import {assertPersonaScopeCompatible} from './PersonaScopeCompatibilityValidator';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {
    AssignmentResponse,
    AssignmentScope,
    AssignmentSubjectType
} from '../../../../../../types/api/assignment';
import type {
    AssignmentGrantRequest,
    AttachablePersona
} from '../../../types/authz/admin/grantTypes';

export type {AssignmentGrantRequest, AttachablePersona};

export interface AssignmentDeleteRequest {
    tenantId: string;
    actorId: string;
    grantor: Caller;
    assignmentId: string;
}

interface ExistingAssignmentGrant {
    id: string;
    subject_type: AssignmentSubjectType;
    subject_id: string;
    persona_id: string;
    persona_key: string;
    scope: AssignmentScope;
    reason: string | null;
    comment: string | null;
    expires_at: string | null;
}

export async function createAssignmentGrant(
    request: AssignmentGrantRequest
): Promise<AssignmentResponse> {
    try {
        // A person named like the CLI marker would make their row look like the CLI's.
        if (request.actorId === LOGIN_ROLE_MIRROR_CREATED_BY) {
            throw RpcError.InvalidParams('reserved actor name');
        }
        const persona = await loadAttachablePersona(
            request.personaId,
            request.tenantId
        );
        const subjectIsServiceUser = await resolveSubjectIsServiceUser(
            request,
            persona.key
        );
        const metadata = validateAssignmentGrant(
            {...request, subjectIsServiceUser},
            persona
        );
        return writeAssignmentGrant(request, metadata);
    } catch (error) {
        await auditAssignmentReject(request, error);
        throw error;
    }
}

// Resolve lazily: the Zitadel lookup only matters for high-risk user grants.
async function resolveSubjectIsServiceUser(
    request: AssignmentGrantRequest,
    personaKey: string
): Promise<boolean> {
    if (request.subjectIsServiceUser !== undefined) {
        return request.subjectIsServiceUser;
    }
    if (request.subjectType !== 'user') return false;
    if (!authzGrantIsHighRisk(personaKey, request.scope.all === true)) {
        return false;
    }
    return userIsServiceUser(request.subjectId);
}

// Everything createAssignmentGrant would reject, checked WITHOUT writing.
// Callers that create an identity first (service users) run this before the
// identity exists, so a rejected grant cannot leave an orphan behind. The
// caller must state the subject kind — there is no subject to look up yet.
export type AssignmentGrantPrecheck = Omit<
    AssignmentGrantRequest,
    'subjectId' | 'actorId' | 'subjectIsServiceUser'
> & {subjectIsServiceUser: boolean};

export async function assertAssignmentGrantAllowed(
    request: AssignmentGrantPrecheck,
    // Callers that already resolved the persona pass it in rather than paying
    // for the same row twice.
    preloaded?: AttachablePersona
): Promise<void> {
    const persona =
        preloaded ??
        (await loadAttachablePersona(request.personaId, request.tenantId));
    validateAssignmentGrant(request, persona);
}

export async function loadAttachablePersona(
    personaId: string,
    tenantId: string
): Promise<AttachablePersona> {
    const rows = await store.queryRows<AttachablePersona>(
        `SELECT key, is_system_managed
           FROM organization.personas
          WHERE id = $1
            AND (tenant_id = $2 OR tenant_id IS NULL)`,
        [personaId, tenantId]
    );
    if (rows.length === 0) throw RpcError.NotFound('persona');
    return rows[0];
}

export async function deleteAssignmentGrant(
    request: AssignmentDeleteRequest
): Promise<{success: true}> {
    const assignment = await loadExistingAssignmentGrant(request);
    try {
        assertGrantorCanDeleteAssignment({grantor: request.grantor});
    } catch (error) {
        await auditAssignmentDeleteReject(request, assignment, error);
        throw error;
    }

    // The function names a refused last-admin removal by its domain kind.
    const result = await withActiveTenantAdmins(
        request.tenantId,
        (activeAdminIds) =>
            store.callMethod(
                'organization.fn_assignment_delete_with_dashboard_activity',
                {
                    p_id: request.assignmentId,
                    p_tenant_id: request.tenantId,
                    p_activity_actor_user_id:
                        request.grantor.getUserId() ?? request.actorId,
                    p_active_admin_ids: activeAdminIds
                }
            )
    ).catch((error: unknown) => {
        throw translatePgError(error, 'assignment delete');
    });
    const rows = (result?.rows ?? []) as Array<{id: string}>;
    if (rows.length === 0) throw RpcError.NotFound('assignment');
    await invalidateAuthzTenant(request.tenantId);
    await readyAuthzAuditWriter().writeAssignmentEvent({
        tenantId: request.tenantId,
        actorId: request.actorId,
        operation: 'delete',
        assignmentId: request.assignmentId,
        subjectType: assignment.subject_type,
        subjectId: assignment.subject_id,
        personaId: assignment.persona_id,
        personaKey: assignment.persona_key,
        scope: assignment.scope,
        metadata: {
            reason: assignment.reason ?? undefined,
            comment: assignment.comment ?? undefined,
            expiresAt: assignment.expires_at ?? undefined
        }
    });
    return {success: true};
}

function validateAssignmentGrant(
    request: Pick<
        AssignmentGrantRequest,
        'grantor' | 'subjectType' | 'scope' | 'metadata'
    > & {subjectIsServiceUser: boolean},
    persona: AttachablePersona
): ReturnType<typeof normalizeAssignmentGrantMetadata> {
    if (!isExplicitScope(request.scope)) {
        throw RpcError.InvalidParams(SCOPE_NOT_EXPLICIT_MESSAGE);
    }
    assertPersonaScopeCompatible({
        personaKey: persona.key,
        scope: request.scope
    });
    assertGrantorCanCreateAssignment({
        grantor: request.grantor,
        personaKey: persona.key,
        personaIsSystemManaged: persona.is_system_managed,
        scope: request.scope,
        subjectType: request.subjectType
    });
    return normalizeAssignmentGrantMetadata({
        metadata: request.metadata ?? {},
        personaKey: persona.key,
        scope: request.scope,
        subjectType: request.subjectType,
        subjectIsServiceUser: request.subjectIsServiceUser
    });
}

async function loadExistingAssignmentGrant(
    request: AssignmentDeleteRequest
): Promise<ExistingAssignmentGrant> {
    const rows = await store.queryRows<ExistingAssignmentGrant>(
        `SELECT a.id::text,
                a.subject_type,
                a.subject_id::text,
                a.persona_id::text,
                p.key AS persona_key,
                organization.fn_assignment_scope_external(a.id, a.scope) AS scope,
                a.reason,
                a.comment,
                a.expires_at::text
           FROM organization.assignments a
           JOIN organization.personas p ON p.id = a.persona_id
          WHERE a.id = $1
            AND a.tenant_id = $2`,
        [request.assignmentId, request.tenantId]
    );
    if (rows.length === 0) throw RpcError.NotFound('assignment');
    return rows[0];
}

async function auditAssignmentReject(
    request: AssignmentGrantRequest,
    error: unknown
): Promise<void> {
    await readyAuthzAuditWriter().writeAssignmentReject({
        tenantId: request.tenantId,
        actorId: request.actorId,
        operation: 'create',
        targetId: request.subjectId,
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        personaId: request.personaId,
        scope: request.scope,
        metadata: request.metadata ?? {},
        reason: errorReason(error)
    });
}

async function auditAssignmentDeleteReject(
    request: AssignmentDeleteRequest,
    assignment: ExistingAssignmentGrant,
    error: unknown
): Promise<void> {
    await readyAuthzAuditWriter().writeAssignmentReject({
        tenantId: request.tenantId,
        actorId: request.actorId,
        operation: 'delete',
        targetId: request.assignmentId,
        subjectType: assignment.subject_type,
        subjectId: assignment.subject_id,
        personaId: assignment.persona_id,
        personaKey: assignment.persona_key,
        scope: assignment.scope,
        metadata: {
            reason: assignment.reason ?? undefined,
            comment: assignment.comment ?? undefined,
            expiresAt: assignment.expires_at ?? undefined
        },
        reason: errorReason(error)
    });
}

function errorReason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function writeAssignmentGrant(
    request: AssignmentGrantRequest,
    metadata: ReturnType<typeof normalizeAssignmentGrantMetadata>
): Promise<AssignmentResponse> {
    const result = await store.callMethod(
        'organization.fn_assignment_create_with_dashboard_activity',
        {
            p_tenant_id: request.tenantId,
            p_subject_type: request.subjectType,
            p_subject_id: request.subjectId,
            p_persona_id: request.personaId,
            p_scope: JSON.stringify(request.scope),
            p_created_by: request.actorId,
            p_reason: metadata.reason,
            p_comment: metadata.comment,
            p_expires_at: metadata.expiresAt,
            p_activity_actor_user_id:
                request.grantor.getUserId() ?? request.actorId
        }
    );
    const rows = (result?.rows ?? []) as AssignmentResponse[];
    const assignment = rows[0];
    await invalidateAuthzTenant(request.tenantId);
    await readyAuthzAuditWriter().writeAssignmentEvent({
        tenantId: request.tenantId,
        actorId: request.actorId,
        operation: 'create',
        assignmentId: assignment.id,
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        personaId: request.personaId,
        scope: request.scope,
        metadata
    });
    return assignment;
}
