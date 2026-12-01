// The adapter that fills the DevicesLiveSource port with the live device
// registry and the event distributor.
import {Injectable} from '@nestjs/common';

import * as DeviceCollector from './DeviceCollector';
import * as EventDistributor from './EventDistributor';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {json_rpc_event} from '../../../../platform/rpc/types';
import type {DevicesLiveSource} from '../../public/ports/devices.liveSource.port';
import type {ConnectedDevice} from '../../public/types/devices.types';

/** Forwards the facade's reads to DeviceCollector and EventDistributor. */
@Injectable()
export class DevicesLiveSourceAdapter implements DevicesLiveSource {
    public getDevice(shellyID: string): ConnectedDevice | undefined {
        return DeviceCollector.getDevice(shellyID);
    }

    public getDeviceOrg(shellyID: string): string | undefined {
        return EventDistributor.getDeviceOrg(shellyID);
    }

    public addEventListener(
        sender: Caller,
        eventName: string,
        options: Record<string, never>,
        cb: (event: json_rpc_event) => void
    ): number {
        return EventDistributor.addEventListener(
            sender,
            eventName,
            options,
            cb
        );
    }

    public removeEventListener(id: number, eventName: string): void {
        EventDistributor.removeEventListener(id, eventName);
    }
}
