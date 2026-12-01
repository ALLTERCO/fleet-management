// What organization tells devices' event distributor; not a Nest token, app wiring fills the slot before boot.
import type {
    OrganizationEvent,
    OrganizationEventData
} from '../types/organization.events.types';

/** What organization's jobs and profile writes tell the event distributor. */
export abstract class OrganizationEvents {
    /** Processes the event and notifies every subscribed client. */
    public abstract processAndNotifyAll(
        event: OrganizationEvent,
        eventData?: OrganizationEventData
    ): Promise<void>;

    /** Tells the organization's clients its profile changed. */
    public abstract emitOrganizationProfileUpdated(id: string): void;
}
