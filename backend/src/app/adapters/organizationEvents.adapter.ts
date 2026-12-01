import * as EventDistributor from '../../modules/devices/application/services/EventDistributor';
import {OrganizationEvents} from '../../modules/organization/public/ports/organization.events.port';

import type {
    OrganizationEvent,
    OrganizationEventData
} from '../../modules/organization/public/types/organization.events.types';

/** organization's events port over devices' event distributor. */
export class OrganizationEventsAdapter implements OrganizationEvents {
    public processAndNotifyAll(
        event: OrganizationEvent,
        eventData?: OrganizationEventData
    ): Promise<void> {
        return EventDistributor.processAndNotifyAll(event, eventData);
    }

    public emitOrganizationProfileUpdated(id: string): void {
        EventDistributor.emitOrganizationProfileUpdated(id);
    }
}
