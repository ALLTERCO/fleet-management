import * as OrganizationDeletionResources from '../../modules/organization-lifecycle/application/services/organizationDeletionResources';
import {PlacesDashboardsOrganizationActivity} from '../../modules/places-dashboards/public/ports/placesDashboards.organizationActivity.port';

import type {PlacesDashboardsActivityInput} from '../../modules/places-dashboards/public/types/placesDashboards.organizationActivity.types';

/** places-dashboards' organization-activity port over organization lifecycle's deletion fence. */
export class PlacesDashboardsOrganizationActivityAdapter
    implements PlacesDashboardsOrganizationActivity
{
    public assertOrganizationWritable(organizationId: string): Promise<void> {
        return OrganizationDeletionResources.assertOrganizationWritable(
            organizationId
        );
    }

    public withOrganizationActivity<T>(
        input: PlacesDashboardsActivityInput,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T> {
        return OrganizationDeletionResources.withOrganizationActivity(
            input,
            work
        );
    }
}
