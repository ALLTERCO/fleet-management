// The slot behind OrgAccessCache for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds it.
import type {OrgAccessCache} from '../authz/identityAccessOrgAccessCache.service';

// One slot, filled as the provider is built.
const slot: {instance?: OrgAccessCache} = {};

export function setOrgAccessCache(instance: OrgAccessCache | undefined): void {
    slot.instance = instance;
}

/** OrgAccessCache; throws while unset (before Nest built it). */
export function readyOrgAccessCache(): OrgAccessCache {
    if (!slot.instance) {
        throw new Error('orgAccessCache_not_ready');
    }
    return slot.instance;
}
