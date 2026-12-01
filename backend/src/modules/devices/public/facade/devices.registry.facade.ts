// devices' registry lookups for other modules (TARGET 6.1): every method forwards
// to today's DeviceCollector function; nothing is kept here.

import {Injectable} from '@nestjs/common';

import * as DeviceCollector from '../../application/services/DeviceCollector';

/** The connected-device registry lookups other modules use. */
@Injectable()
export class DevicesRegistryFacade {
    /** The connected or known device for a shelly id. */
    public getDevice(...args: Parameters<typeof DeviceCollector.getDevice>) {
        return DeviceCollector.getDevice(...args);
    }

    /** Every device in the registry. */
    public getAll(...args: Parameters<typeof DeviceCollector.getAll>) {
        return DeviceCollector.getAll(...args);
    }

    /** Every shelly id in the registry. */
    public getAllShellyIDs(
        ...args: Parameters<typeof DeviceCollector.getAllShellyIDs>
    ) {
        return DeviceCollector.getAllShellyIDs(...args);
    }

    /** Resolves an entity id or a shelly id to its entity and device. */
    public findEntityAndDevice(
        ...args: Parameters<typeof DeviceCollector.findEntityAndDevice>
    ) {
        return DeviceCollector.findEntityAndDevice(...args);
    }
}
