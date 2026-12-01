// What uploads and media ask org lifecycle for (write fence, activity); app fills the slot
import type {PlacesDashboardsActivityInput} from '../types/placesDashboards.organizationActivity.types';

/** The organization write fence and activity registry places-dashboards forwards to. */
export abstract class PlacesDashboardsOrganizationActivity {
    /** Rejects when the organization is being deleted and takes no more writes. */
    public abstract assertOrganizationWritable(
        organizationId: string
    ): Promise<void>;

    /** Runs the work as a registered org activity; its check rejects once the org stops writes */
    public abstract withOrganizationActivity<T>(
        input: PlacesDashboardsActivityInput,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T>;
}
