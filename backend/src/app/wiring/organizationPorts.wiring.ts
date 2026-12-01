// Fills organization's function ports with the upper modules' code; app calls
// it once before boot.

import {setOrganizationEvents} from '../../modules/organization/application/services/ports/events.slot';
import {setOrganizationWriteFence} from '../../modules/organization/organization.module';
import {OrganizationEventsAdapter} from '../adapters/organizationEvents.adapter';
import {OrganizationWriteFenceAdapter} from '../adapters/organizationWriteFence.adapter';

export {OrganizationNamesBootstrap} from '../../modules/organization/application/services/bootstrapOrgNames';

/** Fills organization's ports; call once, before boot. */
export function wireOrganizationPorts(): void {
    setOrganizationWriteFence(new OrganizationWriteFenceAdapter());
    setOrganizationEvents(new OrganizationEventsAdapter());
}
