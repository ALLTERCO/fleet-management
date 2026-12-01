import type {NodeRedOrgDecision} from '../types/automationOrgLock.types';

/** Reason code for an org-lock refusal, on RPC errors and proxy JSON alike. */
export const NODE_RED_WRONG_ORGANIZATION = 'node_red_wrong_organization';

/** Pure rule: no lock configured means "unlocked", else orgs must match. */
export function nodeRedOrgDecision(input: {
    callerOrg: string | undefined;
    lockedOrg: string;
}): NodeRedOrgDecision {
    if (!input.lockedOrg) return 'unlocked';
    return input.callerOrg === input.lockedOrg ? 'allow' : 'deny';
}
