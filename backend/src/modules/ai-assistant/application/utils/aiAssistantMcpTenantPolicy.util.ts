import type {
    EffectiveMcpPolicy,
    TenantMcpPolicy
} from '../types/aiAssistantMcpTenantPolicy.types';

export function resolveMcpPolicy(
    tenant: TenantMcpPolicy | undefined
): EffectiveMcpPolicy {
    return {enabled: tenant?.enabled !== false};
}

// Pull mcpPolicy out of the profile metadata bag; undefined if absent/malformed.
export function readMcpTenantPolicy(
    metadata: unknown
): TenantMcpPolicy | undefined {
    if (!metadata || typeof metadata !== 'object') return undefined;
    const value = (metadata as Record<string, unknown>).mcpPolicy;
    if (!value || typeof value !== 'object') return undefined;
    return value as TenantMcpPolicy;
}
