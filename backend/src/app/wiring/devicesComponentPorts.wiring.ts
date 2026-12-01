// Fills the function ports of devices' RPC components with the upper modules'
// code; app calls it once, as Nest starts building the context. The device
// lifecycle port is a Nest-built adapter that LegacyPortSlots hands to its slot.

import {AutomationFacade} from '../../modules/automation/public/facade/automation.facade';
import {
    setDevicesDeviceListSource,
    setDevicesRequestChecks
} from '../../modules/devices/devices.module';
import {OperationsFacade} from '../../modules/operations/public/facade/operations.facade';
import {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';
import {VirtualDeviceCommandRouter} from '../../modules/virtual-devices/application/services/virtualDevice/commandRouter';
import {DevicesDeviceListSourceAdapter} from '../adapters/devicesDeviceListSource.adapter';
import {DevicesRequestChecksAdapter} from '../adapters/devicesRequestChecks.adapter';

import type {AppLookup} from '../boot/appLookup';

/**
 * Fills devices' component ports; call once, before boot steps run. The
 * context promise serves the ports that need a facade; the sync Node-RED
 * check reads the built app.
 */
export function wireDevicesComponentPorts(context: Promise<AppLookup>): void {
    const built: {app?: AppLookup} = {};
    setDevicesDeviceListSource(
        new DevicesDeviceListSourceAdapter(async () =>
            (await context).get(VirtualDeviceCommandRouter)
        )
    );
    setDevicesRequestChecks(
        new DevicesRequestChecksAdapter(
            async () => (await context).get(PlacesDashboardsFacade),
            async () => (await context).get(OperationsFacade),
            () => built.app?.get(AutomationFacade)
        )
    );
    // A failed build is boot's error; the sync check keeps throwing then.
    void context.then(
        (app) => {
            built.app = app;
        },
        () => undefined
    );
}
