// Fills virtual-devices' function ports with the upper modules' code; app
// calls it once, as Nest starts building the context.
import {AutomationFacade} from '../../modules/automation/public/facade/automation.facade';
import {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';
import {
    setVirtualDevicesNodeRedGuard,
    setVirtualDevicesVisualAssets
} from '../../modules/virtual-devices/virtual-devices.module';
import {VirtualDevicesNodeRedGuardAdapter} from '../adapters/virtualDevicesNodeRedGuard.adapter';
import {VirtualDevicesVisualAssetsAdapter} from '../adapters/virtualDevicesVisualAssets.adapter';

import type {AppLookup} from '../boot/appLookup';

export {BluetoothProvenanceRetention} from '../../modules/virtual-devices/application/services/virtualDevice/bluetoothProvenanceRetention';
export {VirtualDeviceProfileSeeder} from '../../modules/virtual-devices/application/services/virtualDeviceProfileSeeder';

/** Fills virtual-devices' ports; returns the same context. */
export function wireVirtualDevicesPorts(
    context: Promise<AppLookup>
): Promise<AppLookup> {
    const built: {app?: AppLookup} = {};
    setVirtualDevicesVisualAssets(
        new VirtualDevicesVisualAssetsAdapter(async () =>
            (await context).get(PlacesDashboardsFacade)
        )
    );
    setVirtualDevicesNodeRedGuard(
        new VirtualDevicesNodeRedGuardAdapter(() =>
            built.app?.get(AutomationFacade)
        )
    );
    return context.then((app) => {
        built.app = app;
        return app;
    });
}
