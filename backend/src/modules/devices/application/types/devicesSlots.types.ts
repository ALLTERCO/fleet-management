// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type AbstractDevice from '../services/AbstractDevice';
import type {BluAssistConnectionTracker} from '../services/bluAssistConnectionTracker';
import type {BluChildRuntimeHolder} from '../services/bluChildReconcile';
import type {DeviceCollector} from '../services/DeviceCollector';
import type {DeviceLoad} from '../services/device/deviceLoad';
import type {DeviceLoadLedger} from '../services/device/deviceLoadLedger';
import type {DeviceMembershipCache} from '../services/device/deviceMembershipCache';
import type {SnapshotStream} from '../services/device/SnapshotStream';
import type {DeviceGroupLookup} from '../services/deviceGroupLookup';
import type {EventDistributor} from '../services/EventDistributor';
import type {ComposerOwnership} from '../services/entity/composerOwnership';
import type {SensorCaptureStream} from '../services/sensor/SensorCaptureStream';
import type {SensorCapture} from '../services/sensorCapture';

declare module '../services/ports/bluAssistConnectionTracker.slot' {
    interface BluAssistConnectionTrackerSlot
        extends BluAssistConnectionTracker {}
}

declare module '../services/ports/bluChildRuntimeHolder.slot' {
    interface BluChildRuntimeHolderSlot extends BluChildRuntimeHolder {}
}

declare module '../services/ports/composerOwnership.slot' {
    interface ComposerOwnershipSlot extends ComposerOwnership {}
}

declare module '../services/ports/deviceCollector.slot' {
    interface DeviceCollectorSlot extends DeviceCollector {}
}

declare module '../services/ports/deviceEventSink.slot' {
    interface DeviceEventSinkDevice extends AbstractDevice {}
}

declare module '../services/ports/deviceGroupLookup.slot' {
    interface DeviceGroupLookupSlot extends DeviceGroupLookup {}
}

declare module '../services/ports/deviceLoad.slot' {
    interface DeviceLoadSlot extends DeviceLoad {}
}

declare module '../services/ports/deviceLoadLedger.slot' {
    interface DeviceLoadLedgerSlot extends DeviceLoadLedger {}
}

declare module '../services/ports/deviceMembershipCache.slot' {
    interface DeviceMembershipCacheSlot extends DeviceMembershipCache {}
}

declare module '../services/ports/eventDistributor.slot' {
    interface EventDistributorSlot extends EventDistributor {}
}

declare module '../services/ports/sensorCapture.slot' {
    interface SensorCaptureSlot extends SensorCapture {}
}

declare module '../services/ports/sensorCaptureStream.slot' {
    interface SensorCaptureStreamSlot extends SensorCaptureStream {}
}

declare module '../services/ports/snapshotStream.slot' {
    interface SnapshotStreamSlot extends SnapshotStream {}
}
