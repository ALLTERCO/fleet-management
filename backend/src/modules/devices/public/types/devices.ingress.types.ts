// Public types of the devices module for the device connection: the pieces the
// connection layer asks devices for while a device socket is admitted and its
// frames are stored.

import type * as DeviceCollector from '../../application/services/DeviceCollector';
import type {DeviceEventLogger} from '../../application/services/DeviceEventLogger';
import type {
    LifetimeBatch as InternalLifetimeBatch,
    LifetimeQueue
} from '../../application/services/lifetimeQueue';
import type ShellyDeviceFactory from '../../application/services/ShellyDeviceFactory';
import type {DeviceDataBundle as InternalDeviceDataBundle} from '../../application/services/ShellyDeviceFactory';
import type {
    emitBTHomeDiscoveryResult,
    emitShellyDiscoveryDone,
    emitShellyOtaProgress,
    emitShellyPresenceTrack,
    ShellyEvents
} from '../../application/services/ShellyEvents';
import type {captureSensorRows} from '../../application/services/sensorCapture';
import type {StatusStream} from '../../application/services/status/StatusStream';
import type {StatusProjection} from '../../application/services/status/statusProjection';

/** What one gathered device answered before it is built into a device. */
export type DeviceDataBundle = InternalDeviceDataBundle;

/** One drained batch of lifetime counter rows. */
export type LifetimeBatch = InternalLifetimeBatch;

/** The lifetime counter buffer the energy capture writes rows into. */
export type LifetimeRows = Pick<LifetimeQueue, 'enqueue'>;

/** The device factory with its static build calls. */
export type ShellyDeviceBuilder = typeof ShellyDeviceFactory;

/** Builds a device by asking it over HTTP. */
export type DeviceFromHttp = typeof ShellyDeviceFactory.fromHttp;

/** The event journal calls of the device event logger. */
export type DeviceEventJournal = Pick<
    DeviceEventLogger,
    'captureDeviceEvent' | 'captureChanges'
>;

/** The event bus calls device-connection uses. */
export type DeviceEventBus = Pick<
    ShellyEvents,
    'broadcastDeviceEventForBackend' | 'emitDeviceEvent' | 'emitShellyMessage'
>;

/** Emits a presence track event. */
export type EmitShellyPresenceTrack = typeof emitShellyPresenceTrack;

/** Emits a BTHome discovery result. */
export type EmitBTHomeDiscoveryResult = typeof emitBTHomeDiscoveryResult;

/** Emits the end of a discovery run. */
export type EmitShellyDiscoveryDone = typeof emitShellyDiscoveryDone;

/** Emits firmware update progress. */
export type EmitShellyOtaProgress = typeof emitShellyOtaProgress;

/** Records sensor rows from a device frame. */
export type CaptureSensorRows = typeof captureSensorRows;

/** The status stream calls device-connection appends batches with. */
export type DeviceStatusStream = Pick<
    StatusStream,
    'appendStatusBatch' | 'appendStatusBatchBestEffort'
>;

/** The status projection call that projects a persisted batch. */
export type DeviceStatusProjection = Pick<
    StatusProjection,
    'projectPersistedStatusBatch'
>;

/** The live device collector calls the admission flow registers a device with. */
export type DeviceCollectorRegistry = Pick<
    typeof DeviceCollector,
    'register' | 'getDevice'
>;
