import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {
    evaluateAssignmentGrantAuthority,
    evaluateCredentialGrantAuthority,
    type GrantorCredentialKind,
    type GrantorCredentialOperation,
    type GrantorPersona
} from './GrantorAuthorityPolicy';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {
    AssignmentScope,
    AssignmentSubjectType
} from '../../../../../../types/api/assignment';

type Grantor = Pick<
    Caller,
    'hasCredentialBoundary' | 'hasFullTenantAuthority' | 'isPlatformAdmin'
>;

export interface GrantorAuthorityRequest {
    grantor: Grantor;
    personaKey: string;
    personaIsSystemManaged: boolean;
    scope: AssignmentScope;
    subjectType: AssignmentSubjectType;
}

export interface DeleteGrantAuthorityRequest {
    grantor: Grantor;
}

export interface CredentialGrantAuthorityRequest {
    grantor: Grantor;
    credentialKind: GrantorCredentialKind;
    operation: GrantorCredentialOperation;
}

export function assertGrantorCanCreateAssignment(
    request: GrantorAuthorityRequest
): void {
    if (request.personaKey === 'super_admin') {
        throw RpcError.InvalidParams(
            'provider support authority cannot be assigned through FM assignments'
        );
    }

    assertGrantorHasFullAdminAuthority(request.grantor);
    assertGrantorPolicyAllowsAssignment(request);
}

export function assertGrantorCanDeleteAssignment(
    request: DeleteGrantAuthorityRequest
): void {
    assertGrantorHasFullAdminAuthority(request.grantor);
}

export function assertGrantorCanManageCredential(
    request: CredentialGrantAuthorityRequest
): void {
    assertGrantorHasFullAdminAuthority(request.grantor);
    assertGrantorPolicyAllowsCredential(request);
}

function assertGrantorHasFullAdminAuthority(grantor: Grantor): void {
    if (grantor.hasCredentialBoundary()) {
        throw RpcError.Unauthorized();
    }
    if (!grantor.hasFullTenantAuthority()) {
        throw RpcError.Unauthorized();
    }
}

function assertGrantorPolicyAllowsAssignment(
    request: GrantorAuthorityRequest
): void {
    const decision = evaluateAssignmentGrantAuthority({
        grantorPersonas: grantorPersonas(request.grantor),
        personaKey: request.personaKey,
        personaIsSystemManaged: request.personaIsSystemManaged,
        scope: request.scope,
        subjectType: request.subjectType
    });
    if (decision.allowed) return;
    throw RpcError.InvalidParams(decision.reason);
}

function assertGrantorPolicyAllowsCredential(
    request: CredentialGrantAuthorityRequest
): void {
    const decision = evaluateCredentialGrantAuthority({
        grantorPersonas: grantorPersonas(request.grantor),
        credentialKind: request.credentialKind,
        operation: request.operation
    });
    if (decision.allowed) return;
    throw RpcError.InvalidParams(decision.reason);
}

// From the effective rights, never a login role: an admin by assignment can delegate.
export function grantorPersonas(grantor: Grantor): GrantorPersona[] {
    if (grantor.isPlatformAdmin()) return ['platform_admin'];
    return grantor.hasFullTenantAuthority() ? ['admin'] : [];
}
