// The slot behind the JobsControl for the plain exported functions that call it; the organization module fills it when Nest builds the provider.

/** The JobsControl as the slot holds it; ../../types/organizationSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/organizationSlots.types.ts
export interface JobsControlSlot {}

const slot: {instance?: JobsControlSlot} = {};

export function setJobsControl(instance: JobsControlSlot | undefined): void {
    slot.instance = instance;
}

/** The JobsControl; throws while unset (before Nest built it). */
export function readyJobsControl(): JobsControlSlot {
    if (!slot.instance) {
        throw new Error('jobscontrol_not_ready');
    }
    return slot.instance;
}
