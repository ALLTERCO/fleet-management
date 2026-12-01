// The slot behind places-dashboards' organization-activity port; app wiring fills it before boot.

import {NOT_WIRED} from '../../utils/placesDashboardsOrganizationActivitySlot.util';

import type {PlacesDashboardsOrganizationActivity} from '../../../public/ports/placesDashboards.organizationActivity.port';
import type {PlacesDashboardsActivityInput} from '../../../public/types/placesDashboards.organizationActivity.types';

// One slot, filled by app wiring before boot.
const slot: {activity?: PlacesDashboardsOrganizationActivity} = {};

export function setPlacesDashboardsOrganizationActivity(
    activity: PlacesDashboardsOrganizationActivity | undefined
): void {
    slot.activity = activity;
}

/** Rejects when the organization takes no more writes; rejects while unset. */
export function assertOrganizationWritable(
    organizationId: string
): Promise<void> {
    return slot.activity
        ? slot.activity.assertOrganizationWritable(organizationId)
        : Promise.reject(new Error(NOT_WIRED));
}

/** Runs the work as a registered organization activity; rejects while unset. */
export function withOrganizationActivity<T>(
    input: PlacesDashboardsActivityInput,
    work: (assertWritable: () => Promise<void>) => Promise<T>
): Promise<T> {
    return slot.activity
        ? slot.activity.withOrganizationActivity(input, work)
        : Promise.reject(new Error(NOT_WIRED));
}
