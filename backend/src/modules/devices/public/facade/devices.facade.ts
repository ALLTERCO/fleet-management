// devices' functions for other modules (TARGET 6.1): every method forwards
// to today's internal function; nothing is kept here.

import {Injectable} from '@nestjs/common';

import {internalCaller} from '../../../../platform/rpc/callerFactory';
import * as ConfigurationValidation from '../../application/services/configurationValidation';
import * as DevicePassthrough from '../../application/services/devicePassthrough';
import {DevicesLiveSource} from '../ports/devices.liveSource.port';

import type {json_rpc_event, ShellyEvent} from '../../../../platform/rpc/types';
import type {ConfigurationValidationResult} from '../../../../types/api/device';
import type {ConnectedDevice, PassthroughSpec} from '../types/devices.types';

/** What other modules take from devices. */
@Injectable()
export class DevicesFacade {
    public constructor(private readonly live: DevicesLiveSource) {}

    /** Validates the params, finds the device and forwards one firmware RPC to it. */
    public passthroughRpc<P extends {shellyID: string}>(
        params: unknown,
        spec: PassthroughSpec<P>
    ): Promise<unknown> {
        return DevicePassthrough.passthroughRpc<P>(params, spec);
    }

    /** The connected device; undefined when offline or unknown. */
    public getDevice(shellyID: string): ConnectedDevice | undefined {
        return this.live.getDevice(shellyID);
    }

    /** The organization that owns the device; undefined when none. */
    public getDeviceOrg(shellyID: string): string | undefined {
        return this.live.getDeviceOrg(shellyID);
    }

    /** Calls the listener for every Shelly.OtaProgress event; returns the unsubscribe. */
    public onOtaProgress(
        listener: (event: ShellyEvent.OtaProgress) => void
    ): () => void {
        const id = this.live.addEventListener(
            internalCaller(),
            'Shelly.OtaProgress',
            {},
            (event) => {
                if (this.isShellyOtaProgress(event)) listener(event);
            }
        );
        return () => this.live.removeEventListener(id, 'Shelly.OtaProgress');
    }

    /**
     * Validates a configuration profile; entries equal to the stored profile
     * are kept as saved. An omitted `stored` reaches the internal default.
     */
    public validateConfigurationProfile(
        profile: unknown,
        stored?: unknown
    ): ConfigurationValidationResult {
        return ConfigurationValidation.validateConfigurationProfile(
            profile,
            stored
        );
    }

    private isShellyOtaProgress(
        event: json_rpc_event
    ): event is ShellyEvent.OtaProgress {
        return event.method === 'Shelly.OtaProgress';
    }
}
