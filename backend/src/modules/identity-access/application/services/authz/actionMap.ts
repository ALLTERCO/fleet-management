import {
    AUTHZ_ACTION_PATTERNS,
    AUTHZ_ACTIONS,
    AUTHZ_RESOURCE_BY_COMPONENT,
    AUTHZ_RESOURCE_SUGGESTIONS,
    foldAuthzAction
} from '../../../../../types/api/authzCatalog';

import type {
    ComponentName,
    CrudOperation
} from '../../../../../types/api/permissions';

export function authzResourceType(component: ComponentName): string {
    return AUTHZ_RESOURCE_BY_COMPONENT[component] ?? component;
}

export function authzAction(
    component: ComponentName,
    operation: CrudOperation
): string {
    return foldAuthzAction(authzResourceType(component), operation);
}

// The one list of actions the server checks lives in types/api/authzCatalog.ts.
export function enumerateActionVocabulary(): Set<string> {
    return new Set(AUTHZ_ACTIONS);
}

// A simulated action that does not exist would report a decision the runtime never honours.
export function assertKnownAuthzAction(action: string): void {
    if (!enumerateActionVocabulary().has(action)) {
        throw new Error(`Unknown authz action: ${action}`);
    }
}

// Accepts '*', '*:*', '<type>:*', '*:<verb>', '<type>:<verb>'. device:delete/update
// fold into write; device:execute is a real verb.
export function isKnownActionPattern(pattern: string): boolean {
    return AUTHZ_ACTION_PATTERNS.has(pattern);
}

export function isKnownResourceType(name: string): boolean {
    return AUTHZ_RESOURCE_SUGGESTIONS.includes(name);
}

export interface UnknownPolicyNames {
    actions: string[];
    resourceTypes: string[];
}

// Names a policy statement list uses that the server never checks.
export function findUnknownPolicyNames(
    statements: readonly {
        actions: readonly string[];
        not_actions?: readonly string[];
        resource_types: readonly string[];
        not_resource_types?: readonly string[];
    }[]
): UnknownPolicyNames {
    const actions = new Set<string>();
    const resourceTypes = new Set<string>();
    for (const s of statements) {
        for (const a of [...s.actions, ...(s.not_actions ?? [])])
            if (!isKnownActionPattern(a)) actions.add(a);
        for (const r of [...s.resource_types, ...(s.not_resource_types ?? [])])
            if (!isKnownResourceType(r)) resourceTypes.add(r);
    }
    return {actions: [...actions], resourceTypes: [...resourceTypes]};
}
