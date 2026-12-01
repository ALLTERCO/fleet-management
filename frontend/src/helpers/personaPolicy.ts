import {
    AUTHZ_ACTION_PATTERNS,
    AUTHZ_RESOURCE_SUGGESTIONS
} from '@api/authzCatalog';

// The server refuses any other name, so the editor reads the same lists.
export function isValidAction(a: string): boolean {
    return AUTHZ_ACTION_PATTERNS.has(a);
}

export function isValidResourceType(r: string): boolean {
    return AUTHZ_RESOURCE_SUGGESTIONS.includes(r);
}
