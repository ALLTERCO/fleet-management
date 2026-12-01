import {Injectable} from '@nestjs/common';

import {McpTenantPolicy} from '../../modules/ai-assistant/application/services/ai/mcpTenantPolicy';
import {OrganizationMcpPolicyCache} from '../../modules/organization/public/ports/organization.mcpPolicyCache.port';

/** organization's MCP policy cache port over ai-assistant's tenant policy cache. */
@Injectable()
export class OrganizationMcpPolicyCacheAdapter
    implements OrganizationMcpPolicyCache
{
    public constructor(private readonly tenantPolicy: McpTenantPolicy) {}

    public invalidateMcpPolicyCache(orgId: string): void {
        this.tenantPolicy.invalidateMcpPolicyCache(orgId);
    }
}
