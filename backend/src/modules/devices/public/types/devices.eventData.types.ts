// Types other modules see from eventData (TARGET 6.4).

import type {PathChange} from '../../../../platform/rpc/types';
import type AbstractDevice from '../../application/services/AbstractDevice';
import type {BluetoothStatusRoute} from './devices.virtualSource.types';

export type event_data_t = {
    device?: AbstractDevice;
    /** Source device for events that don't carry the full `device` object
     *  (entity/BTHome events). Dispatch scopes delivery by per-device access,
     *  same as `device` — without it such events fan out unscoped. */
    shellyID?: string;
    reason?: string | string[];
    /** Field-level changes for this event. Computed once at the merge
     *  boundary; carries previous + new value per path. Used by:
     *    - EventDistributor path filter (reads `.path`)
     *    - ShellyMessageHandler flush (reads `.prev` to write prev_value
     *      into the time-series row — no PG round-trip)
     *  Pattern adopted from OSIsoft PI's Snapshot Subsystem. */
    changes?: PathChange[];
    serialized?: string;
    /** Tenant the event belongs to. Set on non-device app-domain
     *  events (group/dashboard/location/tag/...) so notifyAll can
     *  filter listeners whose CommandSender belongs to a different
     *  org. Absent for device events (device → org lookup happens
     *  via deviceOrgByShellyId), system-wide notices, and trusted
     *  internal callbacks. */
    organizationId?: string;
    /** When present, deliver only to sessions owned by this user. */
    userId?: string;
    /** Set on a promoted BLU device's status: the device it is, for alert rules. */
    bluetoothRoute?: BluetoothStatusRoute;
};
