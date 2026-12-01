// The slot behind the device proxy trust for plain function files that cannot take it by constructor yet; the web module fills it when Nest builds it.

/** The ProxyTrust as the slot holds it; ../../types/webSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/webSlots.types.ts
export interface ProxyTrustSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: ProxyTrustSlot} = {};

export function setProxyTrust(instance: ProxyTrustSlot | undefined): void {
    slot.instance = instance;
}

/** The proxy trust; throws while unset (before Nest built it). */
export function readyProxyTrust(): ProxyTrustSlot {
    if (!slot.instance) {
        throw new Error('proxy_trust_not_ready');
    }
    return slot.instance;
}
