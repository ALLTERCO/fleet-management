import type {
    ResourceId,
    ScopeFilter
} from '../../../../public/types/identityAccess.types';

export function unrestrictedScope(resourceType: string): ScopeFilter {
    return {kind: 'unrestricted', resourceType};
}

export function denyAllScope(
    resourceType: string,
    reason: string
): ScopeFilter {
    return {kind: 'deny_all', resourceType, reason};
}

export function idScope(
    resourceType: string,
    ids: readonly ResourceId[]
): ScopeFilter {
    return {kind: 'ids', resourceType, ids: [...ids]};
}
