// Device shapes the host hands to templates. A leaf, so device domains and
// mappers can name them without importing the types.ts barrel.

import type {DeviceCapabilities as BackendDeviceCapabilities} from '@api/deviceCapabilities';
import type {DerivedDeviceProfile} from '@api/deviceProfile';
import type {DeviceSource} from '@api/deviceSource';
import type {HostVisual} from './visual';

// What a device MEASURES, not the management operations it supports. Fleet's
// own DeviceCapabilities is that other concept. Mirrors host.ts in the
// templates repository.
export type DeviceEnergyCapability = {
    power_w?: number | null;
    total_energy_wh?: number | null;
};
export type DeviceTemperatureCapability = {
    temperature_c?: number | null;
    humidity_pct?: number | null;
};
export type DeviceRelayCapability = {state: boolean};
export type DeviceDoorCapability = {open: boolean};
export type DeviceMotionCapability = {detected: boolean};
export type DeviceOccupancyCapability = {
    occupied: boolean;
    count?: number | null;
};
/** Water detected. `flood:N.alarm` on a wired sensor, BTHome `moisture`. */
export type DeviceLeakCapability = {detected: boolean};
/** Smoke detected. `smoke:N.alarm` on a wired sensor, BTHome `smoke`. */
export type DeviceSmokeCapability = {detected: boolean};

/** One component the device reports, as its own status names it. `key` is the
 * exact status key ("switch:1"); `type` is the part before the index. */
export type HostDeviceComponent = {
    type: string;
    key: string;
};

export type DeviceControlCapabilities = {
    relay?: number[];
    light?: number[];
    cover?: number[];
    thermostat?: number[];
};

export type DeviceCapabilities = {
    energy?: DeviceEnergyCapability;
    temperature?: DeviceTemperatureCapability;
    relay?: DeviceRelayCapability;
    door?: DeviceDoorCapability;
    motion?: DeviceMotionCapability;
    occupancy?: DeviceOccupancyCapability;
    leak?: DeviceLeakCapability;
    smoke?: DeviceSmokeCapability;
    /** Every component the device's status names, in the order it reports
     * them. Present whenever a status was read, so a template can tell "this
     * device has no switch" from "this device reported nothing at all"
     * instead of guessing from the model name. */
    components?: readonly HostDeviceComponent[];
};

/** How to render a device's identifying picture. Fleet Manager resolves this
 * once (via resolveDeviceLogo, its single source of image logic); templates
 * only render the descriptor and never compute an image URL themselves. */
export type HostDeviceLogo = HostVisual;

/** Battery reading, when the device reports one. */
export type HostDeviceBattery = {
    percent?: number;
    /** True when running on external power rather than the cell. */
    external?: boolean;
};

/** Which firmware channels have a newer version waiting. */
export type HostDeviceFirmwareUpdate = {
    stable?: string;
    beta?: string;
};

/** Link quality, when the device reports it. */
export type HostDeviceSignal = {
    /** dBm. Higher is better; roughly -60 good, -75 usable. */
    rssi?: number;
    ssid?: string;
};

export type HostDevice = {
    shellyID: string;
    /** Replacement-stable device.list identity. `shellyID` is the current
     * external routing identifier and may change after a hardware swap. */
    id: number;
    name?: string;
    /** Model or app name, whichever the device reported. Kept for the callers
     * that already read it; `model` below is the unfolded one. */
    type?: string;
    /** Hardware model on its own. `type` folds model and app into one string,
     * so a template could not tell which it had. */
    model?: string;
    /** Device picture descriptor, resolved host-side from the device model. */
    logo?: HostDeviceLogo;
    online?: boolean;
    /** The backend's own presence. `pending` means still being admitted —
     * it used to be flattened to `offline`, which reads as dead. */
    presence?: 'online' | 'offline' | 'pending';
    /** First group the device belongs to, so templates can group without a join. */
    groupId?: number | string | null;
    groupIds?: number[];
    locationId?: number | null;
    tagIds?: number[];
    /** Catalog classification assigned to the device, e.g. 'lighting'.
     * Null for virtual and BLU records, which have no kind. */
    kind?: string | null;
    capabilities?: DeviceCapabilities;
    /** What the device supports DOING — backup, firmware, Matter, add-ons,
     * Wall Display. `capabilities` above is what it MEASURES; two different
     * questions, and the backend answers both. */
    supports?: BackendDeviceCapabilities;
    /** Battery reading, absent on mains devices. */
    battery?: HostDeviceBattery;
    /** Link quality, absent when the device reports none. */
    signal?: HostDeviceSignal;
    /** Firmware waiting, by channel. Absent means never checked; present
     * with no channel means checked and up to date. */
    firmwareUpdate?: HostDeviceFirmwareUpdate;
    /** Physical controls derived from actual component keys in device status. */
    controlCapabilities?: DeviceControlCapabilities;
    /** Epoch millis the backend last heard from the device. Absent when the
     * payload carries none, so a reading's age stays unknown rather than made up. */
    lastReportTs?: number;
    /** How the device is connected. `online` says whether it is reachable;
     * this says by what route. Typed, because this comment used to say
     * "websocket" and templates believed it. */
    source?: DeviceSource;
    /** The device's own Shelly.ListMethods output — what it actually supports.
     * Fleet Manager decides which actions to show from this, so a template that
     * cannot read it has to guess from the model name. */
    methods?: string[];
    /** Composed entity ids on this device, for per-entity UI. */
    entities?: string[];
    /** ms-epoch of the last sleep event. A battery sensor that is sleeping is
     * not a dead one, and without this the two look identical. */
    lastSeenSleepingMs?: number;
    /** What Fleet Manager worked out about the device: its family, the
     * component types it has, the derived flags. NOT the device's own word —
     * Shelly's `profile` is the operating mode of a multi-profile device and
     * reaches you as `info.profile`. */
    derivedProfile?: DerivedDeviceProfile;
    status?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    raw?: unknown;
};
