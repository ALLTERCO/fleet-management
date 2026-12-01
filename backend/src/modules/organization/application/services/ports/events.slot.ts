// The slot behind organization's events port; app wiring fills it before boot.
import type {OrganizationEvents} from '../../../public/ports/organization.events.port';
import type {
    OrganizationEvent,
    OrganizationEventData
} from '../../../public/types/organization.events.types';

// One slot, filled by app wiring before boot.
const slot: {events?: OrganizationEvents} = {};

export function setOrganizationEvents(
    events: OrganizationEvents | undefined
): void {
    slot.events = events;
}

/** Sends the event to subscribed clients; resolves without sending while unset. */
export function processAndNotifyAll(
    event: OrganizationEvent,
    eventData?: OrganizationEventData
): Promise<void> {
    return slot.events
        ? slot.events.processAndNotifyAll(event, eventData)
        : Promise.resolve();
}

/** Tells the organization's clients its profile changed; nothing while unset. */
export function emitOrganizationProfileUpdated(id: string): void {
    slot.events?.emitOrganizationProfileUpdated(id);
}
