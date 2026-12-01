// The slot behind IdentityAccessGroupPolicyService for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.
import type {IdentityAccessGroupPolicyService} from '../identityAccessGroupPolicy.service';

// One slot, filled as the provider is built.
const slot: {instance?: IdentityAccessGroupPolicyService} = {};

export function setGroupPolicy(
    instance: IdentityAccessGroupPolicyService | undefined
): void {
    slot.instance = instance;
}

/** IdentityAccessGroupPolicyService; throws while unset (before Nest built it). */
export function readyGroupPolicy(): IdentityAccessGroupPolicyService {
    if (!slot.instance) {
        throw new Error('groupPolicy_not_ready');
    }
    return slot.instance;
}
