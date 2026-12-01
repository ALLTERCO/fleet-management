import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';

/** What PlacesDashboardsDeviceEventsService offers its takers. */
interface PlacesDashboardsDeviceEventsServiceContract
    extends Pick<
        PlacesDashboardsDeviceEventsService,
        | 'emitDashboardCreated'
        | 'emitDashboardDeleted'
        | 'emitDashboardItemsChanged'
        | 'emitDashboardOrderChanged'
        | 'emitDashboardSettingsChanged'
        | 'emitDashboardUpdated'
        | 'emitLocationAssignmentRemoved'
        | 'emitLocationAssignmentSet'
        | 'emitLocationAssignmentsSet'
        | 'emitLocationCreated'
        | 'emitLocationDeleted'
        | 'emitLocationUpdated'
        | 'invalidateOrganizationAccess'
    > {}

/** The one place places-dashboards reaches the device module's event distributor from. */
@Injectable()
export class PlacesDashboardsDeviceEventsService
    implements PlacesDashboardsDeviceEventsServiceContract
{
    public constructor(private readonly devicesEvents: DevicesEventsFacade) {}

    public emitDashboardCreated(
        ...args: Parameters<DevicesEventsFacade['emitDashboardCreated']>
    ): ReturnType<DevicesEventsFacade['emitDashboardCreated']> {
        return this.devicesEvents.emitDashboardCreated(...args);
    }

    public emitDashboardDeleted(
        ...args: Parameters<DevicesEventsFacade['emitDashboardDeleted']>
    ): ReturnType<DevicesEventsFacade['emitDashboardDeleted']> {
        return this.devicesEvents.emitDashboardDeleted(...args);
    }

    public emitDashboardItemsChanged(
        ...args: Parameters<DevicesEventsFacade['emitDashboardItemsChanged']>
    ): ReturnType<DevicesEventsFacade['emitDashboardItemsChanged']> {
        return this.devicesEvents.emitDashboardItemsChanged(...args);
    }

    public emitDashboardOrderChanged(
        ...args: Parameters<DevicesEventsFacade['emitDashboardOrderChanged']>
    ): ReturnType<DevicesEventsFacade['emitDashboardOrderChanged']> {
        return this.devicesEvents.emitDashboardOrderChanged(...args);
    }

    public emitDashboardSettingsChanged(
        ...args: Parameters<DevicesEventsFacade['emitDashboardSettingsChanged']>
    ): ReturnType<DevicesEventsFacade['emitDashboardSettingsChanged']> {
        return this.devicesEvents.emitDashboardSettingsChanged(...args);
    }

    public emitDashboardUpdated(
        ...args: Parameters<DevicesEventsFacade['emitDashboardUpdated']>
    ): ReturnType<DevicesEventsFacade['emitDashboardUpdated']> {
        return this.devicesEvents.emitDashboardUpdated(...args);
    }

    public emitLocationAssignmentRemoved(
        ...args: Parameters<
            DevicesEventsFacade['emitLocationAssignmentRemoved']
        >
    ): ReturnType<DevicesEventsFacade['emitLocationAssignmentRemoved']> {
        return this.devicesEvents.emitLocationAssignmentRemoved(...args);
    }

    public emitLocationAssignmentSet(
        ...args: Parameters<DevicesEventsFacade['emitLocationAssignmentSet']>
    ): ReturnType<DevicesEventsFacade['emitLocationAssignmentSet']> {
        return this.devicesEvents.emitLocationAssignmentSet(...args);
    }

    public emitLocationAssignmentsSet(
        ...args: Parameters<DevicesEventsFacade['emitLocationAssignmentsSet']>
    ): ReturnType<DevicesEventsFacade['emitLocationAssignmentsSet']> {
        return this.devicesEvents.emitLocationAssignmentsSet(...args);
    }

    public emitLocationCreated(
        ...args: Parameters<DevicesEventsFacade['emitLocationCreated']>
    ): ReturnType<DevicesEventsFacade['emitLocationCreated']> {
        return this.devicesEvents.emitLocationCreated(...args);
    }

    public emitLocationDeleted(
        ...args: Parameters<DevicesEventsFacade['emitLocationDeleted']>
    ): ReturnType<DevicesEventsFacade['emitLocationDeleted']> {
        return this.devicesEvents.emitLocationDeleted(...args);
    }

    public emitLocationUpdated(
        ...args: Parameters<DevicesEventsFacade['emitLocationUpdated']>
    ): ReturnType<DevicesEventsFacade['emitLocationUpdated']> {
        return this.devicesEvents.emitLocationUpdated(...args);
    }

    public invalidateOrganizationAccess(
        ...args: Parameters<DevicesEventsFacade['invalidateOrganizationAccess']>
    ): ReturnType<DevicesEventsFacade['invalidateOrganizationAccess']> {
        return this.devicesEvents.invalidateOrganizationAccess(...args);
    }
}
