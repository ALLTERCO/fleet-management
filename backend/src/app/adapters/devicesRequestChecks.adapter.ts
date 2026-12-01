import {DevicesRequestChecks} from '../../modules/devices/public/ports/devices.requestChecks.port';

import type {AutomationFacade} from '../../modules/automation/public/facade/automation.facade';
import type {
    DevicesNodeRedServiceCall,
    DevicesRelationshipsGetInput,
    DevicesRelationshipsQueryInput
} from '../../modules/devices/public/types/devices.requestChecks.types';
import type {OperationsFacade} from '../../modules/operations/public/facade/operations.facade';
import type {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';
import type {Caller} from '../../platform/rpc/Caller';
import type {
    DeviceRelationshipsQueryResponse,
    DeviceRelationshipsResponse
} from '../../types/api/device';

/**
 * devices' request-checks port over places-dashboards', operations' and
 * automation's facades. The async members take their facade from Nest when
 * called; the Node-RED check is sync, so it needs the built app.
 */
export class DevicesRequestChecksAdapter implements DevicesRequestChecks {
    public constructor(
        private readonly placesDashboards: () => Promise<PlacesDashboardsFacade>,
        private readonly operations: () => Promise<OperationsFacade>,
        private readonly automation: () => AutomationFacade | undefined
    ) {}

    public async assertAssetBelongsToOrg(
        organizationId: string,
        assetId: string | null | undefined
    ): Promise<void> {
        const facade = await this.placesDashboards();
        return facade.assertAssetBelongsToOrg(organizationId, assetId);
    }

    public async getDeviceRelationships(
        input: DevicesRelationshipsGetInput
    ): Promise<DeviceRelationshipsResponse> {
        const facade = await this.operations();
        return facade.getDeviceRelationships(input);
    }

    public async queryDeviceRelationships(
        input: DevicesRelationshipsQueryInput
    ): Promise<DeviceRelationshipsQueryResponse> {
        const facade = await this.operations();
        return facade.queryDeviceRelationships(input);
    }

    public assertNodeRedServiceMayCall(
        sender: Caller,
        call: DevicesNodeRedServiceCall
    ): void {
        const facade = this.automation();
        if (!facade) {
            throw new Error(
                'Devices request checks port is used before the app is built'
            );
        }
        facade.assertNodeRedServiceMayCall(sender, call);
    }
}
