// Per-org MCP kill-switch in the org-profile metadata bag; the level lives on the key

import {OrganizationFacade} from '@modules/organization/public/facade/organization.facade';
import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    readMcpTenantPolicy,
    resolveMcpPolicy
} from '../../utils/aiAssistantMcpTenantPolicy.util';

import type {
    EffectiveMcpPolicy,
    TenantMcpPolicy
} from '../../types/aiAssistantMcpTenantPolicy.types';

// An unconfirmable switch (no org, cold-cache read failure) reads as off
const FAIL_CLOSED: EffectiveMcpPolicy = {enabled: false};

type ProfileReader = (
    orgId: string
) => Promise<{metadata: Record<string, unknown>} | null>;

// Short-lived tenant bag cache: no DB read per /mcp call, and a blip serves the last value
interface CacheEntry {
    tenant: TenantMcpPolicy | undefined;
    exp: number;
}
const CACHE_TTL_MS = 30_000;

/** What McpTenantPolicy offers its takers. */
interface McpTenantPolicyContract
    extends Pick<
        McpTenantPolicy,
        'invalidateMcpPolicyCache' | 'getEffectiveMcpPolicy'
    > {}

@Injectable()
export class McpTenantPolicy implements McpTenantPolicyContract {
    private readonly logger = getLogger('mcp-tenant-policy');

    private readonly cache = new Map<string, CacheEntry>();

    public constructor(private readonly organization: OrganizationFacade) {}

    // Drops an org's cached policy so a SetProfile write shows at once; same process as writer
    invalidateMcpPolicyCache(orgId: string): void {
        this.cache.delete(orgId);
    }

    async getEffectiveMcpPolicy(
        orgId: string | undefined,
        readProfile: ProfileReader = (id) =>
            this.organization.readOrganizationProfile(id),
        nowMs: number = Date.now()
    ): Promise<EffectiveMcpPolicy> {
        // An org is always required; a principal without one gets no MCP.
        if (!orgId) return FAIL_CLOSED;
        const hit = this.cache.get(orgId);
        if (hit && nowMs < hit.exp) return resolveMcpPolicy(hit.tenant);
        try {
            const profile = await readProfile(orgId);
            const tenant = readMcpTenantPolicy(profile?.metadata);
            this.cache.set(orgId, {tenant, exp: nowMs + CACHE_TTL_MS});
            return resolveMcpPolicy(tenant);
        } catch (err) {
            // Warm cache serves the last switch through a blip; cold cache fails closed and logs
            this.logger.warn(
                'mcpPolicy read failed for org %s; serving %s',
                orgId,
                hit ? 'cached switch' : 'fail-closed (no cache)',
                {err}
            );
            return hit ? resolveMcpPolicy(hit.tenant) : FAIL_CLOSED;
        }
    }
}
