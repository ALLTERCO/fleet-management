// The slot behind the control-plane contract paths for plain function files that cannot take it by constructor yet; rpc-core's module fills it when Nest builds it.

/** The ContractPaths as the slot holds it; ../../types/rpcCoreSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/rpcCoreSlots.types.ts
export interface ContractPathsSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: ContractPathsSlot} = {};

export function setContractPaths(
    instance: ContractPathsSlot | undefined
): void {
    slot.instance = instance;
}

/** The contract paths; throws while unset (before Nest built it). */
export function readyContractPaths(): ContractPathsSlot {
    if (!slot.instance) {
        throw new Error('contract_paths_not_ready');
    }
    return slot.instance;
}
