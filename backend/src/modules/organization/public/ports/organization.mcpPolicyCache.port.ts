// A Nest token: app's ports module provides it and LegacyPortSlots fills the slot.

/** What organization's profile write tells ai-assistant: drop the cached MCP policy. */
export abstract class OrganizationMcpPolicyCache {
    /** Drops the organization's cached MCP policy so the next read sees the new profile. */
    public abstract invalidateMcpPolicyCache(orgId: string): void;
}
