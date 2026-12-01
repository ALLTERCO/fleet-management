// Public types of the devices module for the live device other modules read:
// the device row fields, the connected Shelly device and the plugin contract.

import type AbstractDevice from '../../application/services/AbstractDevice';
import type ShellyDevice from '../../application/services/ShellyDevice';
import type {FleetManagerPlugin as InternalFleetManagerPlugin} from '../../application/types/eventData';

/** The live device as read by alerts, reports, operations and dashboards. */
export type LiveDevice = Pick<
    AbstractDevice,
    | 'id'
    | 'shellyID'
    | 'info'
    | 'status'
    | 'config'
    | 'entities'
    | 'profile'
    | 'meta'
    | 'presence'
    | 'capabilities'
    | 'online'
    | 'transport'
    | 'source'
    | 'methods'
    | 'lastReportTs'
    | 'disconnectedAtMs'
    | 'toJSON'
    | 'toListJSON'
    | 'sendRPC'
>;

/** The live device passed on to code that wants the whole device. */
export type FullLiveDevice = AbstractDevice;

/** The Shelly device an admission step builds, checks and registers. */
export type ConnectedShellyDevice = ShellyDevice;

/** The plugin contract that receives server events. */
export type FleetManagerPlugin = InternalFleetManagerPlugin;
