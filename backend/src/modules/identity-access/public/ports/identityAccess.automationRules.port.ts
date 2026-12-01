// What identity-access asks automation's access rules. The app's ports module
// provides it (src/app/ports.module.ts) and LegacyPortSlots fills the slot.
import type {AutomationRulesPrincipal} from '../types/identityAccess.automationRules.types';

/** Automation's rules for who may manage automations. */
export abstract class AutomationRules {
    /** May this caller manage automations? */
    public abstract accessAllowed(principal: AutomationRulesPrincipal): boolean;
    /** May a caller from this organization reach this Node-RED? */
    public abstract orgAllows(orgId: string | undefined): boolean;
}
