// The slot behind the two EnergyRepository instances for the plain exported readers that call them; the energy module fills it when Nest builds the providers.

/** The EnergyRepository as the slot holds it; ../../types/energySlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/energySlots.types.ts
export interface EnergyRepositorySlot {}

export type EnergyRepositoryKind = 'default' | 'reportJob';

const slot: Partial<
    Record<EnergyRepositoryKind, Promise<EnergyRepositorySlot>>
> = {};

export function setEnergyRepository(
    kind: EnergyRepositoryKind,
    instance: Promise<EnergyRepositorySlot> | undefined
): void {
    slot[kind] = instance;
}

/** The repository of that kind; undefined while unset (before Nest built it). */
export function energyRepositoryOf(
    kind: EnergyRepositoryKind
): Promise<EnergyRepositorySlot> | undefined {
    return slot[kind];
}
