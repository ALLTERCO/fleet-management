// The slot behind identity-access's automation rules port; app wiring fills it before boot.
import type {AutomationRules} from '../../../public/ports/identityAccess.automationRules.port';
import type {AutomationRulesPrincipal} from '../../../public/types/identityAccess.automationRules.types';

const NOT_WIRED = 'Identity-access automation rules port is not wired';
const slot: {rules?: AutomationRules} = {};

export function setAutomationRules(rules: AutomationRules | undefined): void {
    slot.rules = rules;
}

/** Throws while unset: a permission check never answers by mistake. */
export function accessAllowed(principal: AutomationRulesPrincipal): boolean {
    if (!slot.rules) {
        throw new Error(NOT_WIRED);
    }
    return slot.rules.accessAllowed(principal);
}

/** Throws while unset: a permission check never answers by mistake. */
export function orgAllows(orgId: string | undefined): boolean {
    if (!slot.rules) {
        throw new Error(NOT_WIRED);
    }
    return slot.rules.orgAllows(orgId);
}
