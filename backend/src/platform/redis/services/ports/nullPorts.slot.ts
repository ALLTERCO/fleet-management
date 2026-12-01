// The slot behind the in-process fallback ports for plain function files; NullPorts fills it when Nest builds it (specs fill it in a setup file).

/** The NullPorts as the slot holds it; ../../types/redisSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/redisSlots.types.ts
export interface NullPortsSlot {}

// One slot, filled as the provider is built.
const slot: {ports?: NullPortsSlot} = {};

export function setNullPorts(ports: NullPortsSlot | undefined): void {
    slot.ports = ports;
}

/** The fallback port set; throws while unset (before Nest built it). */
export function readyNullPorts(): NullPortsSlot {
    if (!slot.ports) {
        throw new Error('null_ports_not_ready');
    }
    return slot.ports;
}
