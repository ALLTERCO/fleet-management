// The slot behind the socket sender for plain function files that cannot take it by constructor yet; the web module fills it when Nest builds it.

/** The SocketSender as the slot holds it; ../../types/webSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/webSlots.types.ts
export interface SocketSenderSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: SocketSenderSlot} = {};

export function setSocketSender(instance: SocketSenderSlot | undefined): void {
    slot.instance = instance;
}

/** The socket sender; throws while unset (before Nest built it). */
export function readySocketSender(): SocketSenderSlot {
    if (!slot.instance) {
        throw new Error('socket_sender_not_ready');
    }
    return slot.instance;
}
