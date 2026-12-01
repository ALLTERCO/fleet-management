// The slot behind the OrganizationModel for the plain exported functions that call it; the organization module fills it when Nest builds the provider.

/** The OrganizationModel as the slot holds it; ../../types/organizationSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/organizationSlots.types.ts
export interface OrganizationModelSlot {}

const slot: {instance?: OrganizationModelSlot} = {};

export function setOrganizationModel(
    instance: OrganizationModelSlot | undefined
): void {
    slot.instance = instance;
}

/** The OrganizationModel; throws while unset (before Nest built it). */
export function readyOrganizationModel(): OrganizationModelSlot {
    if (!slot.instance) {
        throw new Error('organizationmodel_not_ready');
    }
    return slot.instance;
}
