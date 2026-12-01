import {Injectable} from '@nestjs/common';

import {automationAccessAllowed} from '../../modules/automation/application/services/nodeRed/access';
import {OrgLock} from '../../modules/automation/application/services/nodeRed/orgLock';
import {AutomationRules} from '../../modules/identity-access/public/ports/identityAccess.automationRules.port';

import type {AutomationRulesPrincipal} from '../../modules/identity-access/public/types/identityAccess.automationRules.types';

/** identity-access's automation rules port over automation's access and org-lock rules. */
@Injectable()
export class IdentityAccessAutomationRulesAdapter implements AutomationRules {
    public constructor(private readonly orgLock: OrgLock) {}

    public accessAllowed(principal: AutomationRulesPrincipal): boolean {
        return automationAccessAllowed(principal);
    }

    public orgAllows(orgId: string | undefined): boolean {
        return this.orgLock.nodeRedOrgAllows(orgId);
    }
}
