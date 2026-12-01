// devices' device event subscription and gateway route reads for other modules (TARGET 6.4): every method
// forwards to today's ShellyEvents; nothing is kept here and nothing runs at construction.

import {Injectable} from '@nestjs/common';

import {
    promotedStatusRoutesForGateway,
    ShellyEvents
} from '../../application/services/ShellyEvents';

/** The device event bus and gateway route lookup that class callers in other modules use. */
@Injectable()
export class DevicesShellyEventsFacade {
    public constructor(private readonly shellyEvents: ShellyEvents) {}

    /** Forwards to ShellyEvents.onDeviceEvent; returns the unsubscribe. */
    public onDeviceEvent(...args: Parameters<ShellyEvents['onDeviceEvent']>) {
        return this.shellyEvents.onDeviceEvent(...args);
    }

    /** Forwards to ShellyEvents.promotedStatusRoutesForGateway. */
    public promotedStatusRoutesForGateway(
        ...args: Parameters<typeof promotedStatusRoutesForGateway>
    ) {
        return promotedStatusRoutesForGateway(...args);
    }
}
