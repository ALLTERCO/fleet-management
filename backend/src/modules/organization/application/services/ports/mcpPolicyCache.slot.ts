// The slot behind organization's MCP policy cache port; app wiring fills it before boot.
import type {OrganizationMcpPolicyCache} from '../../../public/ports/organization.mcpPolicyCache.port';

// One slot, filled by app wiring before boot.
const slot: {cache?: OrganizationMcpPolicyCache} = {};

export function setOrganizationMcpPolicyCache(
    cache: OrganizationMcpPolicyCache | undefined
): void {
    slot.cache = cache;
}

/** Drops the organization's cached MCP policy; a no-op while unset (nothing cached without the assistant). */
export function invalidateMcpPolicyCache(orgId: string): void {
    slot.cache?.invalidateMcpPolicyCache(orgId);
}
