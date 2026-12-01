import {Module} from '@nestjs/common';

import {RedisModule} from '../../platform/redis/redis.module';
import {RegistryModule} from '../../platform/rpc/rpc-core.module';
import {AuditFacadeModule} from '../audit/public/auditFacade.module';
import {IdentityAccessModule} from '../identity-access/identity-access.module';
import {BluetoothAutoPromoter} from './application/services/BluetoothAutoPromoter';
import {BluAssistConnectionTracker} from './application/services/bluAssistConnectionTracker';
import {BluChildRuntimeHolder} from './application/services/bluChildReconcile';
import AssignmentComponent from './application/services/component/AssignmentComponent';
import DeviceComponent from './application/services/component/DeviceComponent';
import DeviceEventComponent from './application/services/component/DeviceEventComponent';
import EntityComponent from './application/services/component/EntityComponent';
import GroupComponent from './application/services/component/GroupComponent';
import KindComponent from './application/services/component/KindComponent';
import SensorComponent from './application/services/component/SensorComponent';
import ServesComponent from './application/services/component/ServesComponent';
import TagComponent from './application/services/component/TagComponent';
import {ConfigurationProfilesService} from './application/services/configurationProfiles';
import {ConsoleLogFanout} from './application/services/consoleLogFanout';
import {DeviceCollector} from './application/services/DeviceCollector';
import {DeviceEventLogger} from './application/services/DeviceEventLogger';
import {AnomalyMetric} from './application/services/device/AnomalyMetric';
import {DeviceLoad} from './application/services/device/deviceLoad';
import {DeviceLoadLedger} from './application/services/device/deviceLoadLedger';
import {DeviceMembershipCache} from './application/services/device/deviceMembershipCache';
import {IngestDrainer} from './application/services/device/IngestDrainer';
import {SnapshotDrainer} from './application/services/device/SnapshotDrainer';
import {SnapshotStream} from './application/services/device/SnapshotStream';
import {DeviceEventDrainer} from './application/services/deviceEvents/DeviceEventDrainer';
import {DeviceEventStream} from './application/services/deviceEvents/DeviceEventStream';
import {WriteDeviceEventRow} from './application/services/deviceEvents/writeDeviceEventRow';
import {DeviceGroupLookup} from './application/services/deviceGroupLookup';
import {DevicesComposerLog} from './application/services/devicesComposerLog.service';
import {DeviceListCache} from './application/services/devicesListCache.service';
import {DevicesLiveSourceAdapter} from './application/services/devicesLiveSource.service';
import {DeviceOrgIndex} from './application/services/devicesOrgIndex.service';
import {EventDistributor} from './application/services/EventDistributor';
import {ActionAdapter} from './application/services/entity/actionAdapter';
import {Capabilities} from './application/services/entity/capabilities';
import {ComposerOwnership} from './application/services/entity/composerOwnership';
import {ComposerRegistry} from './application/services/entity/composerRegistry';
import {ComposerSeed} from './application/services/entity/composerSeed';
import {LifetimeQueueService} from './application/services/lifetimeQueue';
import {setBluAssistConnectionTracker} from './application/services/ports/bluAssistConnectionTracker.slot';
import {setBluChildRuntimeHolder} from './application/services/ports/bluChildRuntimeHolder.slot';
import {composerLog} from './application/services/ports/composerLog.slot';
import {setComposerOwnership} from './application/services/ports/composerOwnership.slot';
import {setConsoleLogFanout} from './application/services/ports/consoleLogFanout.slot';
import {setDeviceCollector} from './application/services/ports/deviceCollector.slot';
import {setDeviceGroupLookup} from './application/services/ports/deviceGroupLookup.slot';
import {setDeviceListCache} from './application/services/ports/deviceListCache.slot';
import {setDeviceLoad} from './application/services/ports/deviceLoad.slot';
import {setDeviceLoadLedger} from './application/services/ports/deviceLoadLedger.slot';
import {setDeviceMembershipCache} from './application/services/ports/deviceMembershipCache.slot';
import {setDeviceOrgIndex} from './application/services/ports/deviceOrgIndex.slot';
import {setEventDistributor} from './application/services/ports/eventDistributor.slot';
import {setSensorCapture} from './application/services/ports/sensorCapture.slot';
import {setSensorCaptureStream} from './application/services/ports/sensorCaptureStream.slot';
import {setSnapshotStream} from './application/services/ports/snapshotStream.slot';
import {ShellyEvents} from './application/services/ShellyEvents';
import {SensorCaptureDrainer} from './application/services/sensor/SensorCaptureDrainer';
import {SensorCaptureStream} from './application/services/sensor/SensorCaptureStream';
import {SensorCapture} from './application/services/sensorCapture';
import {StatusDrainer} from './application/services/status/StatusDrainer';
import {StatusOverflowStream} from './application/services/status/StatusOverflowStream';
import {StatusStream} from './application/services/status/StatusStream';
import {StatusProjection} from './application/services/status/statusProjection';
import {CustomKindGaugeScheduler} from './application/workers/device/CustomKindGaugeScheduler';
import {DevicePurgeWorker} from './application/workers/devicePurgeWorker';
import {DeviceLoadReconcileWorker} from './application/workers/devicesLoadReconcile.worker';
import {SensorTotalsScheduler} from './application/workers/sensorTotalsScheduler';
import {DevicesBluetoothFacade} from './public/facade/devices.bluetooth.facade';
import {DevicesConfigurationProfilesFacade} from './public/facade/devices.configurationProfiles.facade';
import {DevicesDeviceRpcFacade} from './public/facade/devices.deviceRpc.facade';
import {DevicesFacade} from './public/facade/devices.facade';
import {DevicesLiveSource} from './public/ports/devices.liveSource.port';

export {setDevicesAccessWatch} from './application/services/ports/accessWatch.slot';
export {setDevicesDebugToggles} from './application/services/ports/debugToggles.slot';
export {setDevicesDeviceFence} from './application/services/ports/deviceFence.slot';
export {setDevicesDeviceLifecycle} from './application/services/ports/deviceLifecycle.slot';
export {setDevicesDeviceListSource} from './application/services/ports/deviceListSource.slot';
export {setDevicesDeviceRemovalCaches} from './application/services/ports/deviceRemovalCaches.slot';
export {setDevicesEnergySensorReads} from './application/services/ports/energySensorReads.slot';
export {setDevicesJournalRule} from './application/services/ports/journalRule.slot';
export {setDevicesPushBatch} from './application/services/ports/pushBatch.slot';
export {setDevicesReplacement} from './application/services/ports/replacement.slot';
export {setDevicesRequestChecks} from './application/services/ports/requestChecks.slot';
export {setDevicesRetiredDevices} from './application/services/ports/retiredDevices.slot';
export {setDevicesStatusEnergy} from './application/services/ports/statusEnergy.slot';
export {setDevicesStatusFieldClassifier} from './application/services/ports/statusFieldClassifier.slot';
export {setDevicesStatusVirtualProjection} from './application/services/ports/statusVirtualProjection.slot';
export {setDevicesVirtualRoleHistory} from './application/services/ports/virtualRoleHistory.slot';
export {DevicesBluetoothFacade} from './public/facade/devices.bluetooth.facade';
export {DevicesConfigurationProfilesFacade} from './public/facade/devices.configurationProfiles.facade';
export {DevicesDeviceRpcFacade} from './public/facade/devices.deviceRpc.facade';
export {DevicesFacade} from './public/facade/devices.facade';
export {DevicesAccessWatch} from './public/ports/devices.accessWatch.port';
export {DevicesDeviceRemovalCaches} from './public/ports/devices.deviceRemovalCaches.port';
export {DevicesDeviceFence} from './public/ports/devices.fence.port';
export {DevicesJournalRule} from './public/ports/devices.journalRule.port';
export {DevicesPushBatch} from './public/ports/devices.pushBatch.port';
export {DevicesRetiredDevices} from './public/ports/devices.retiredDevices.port';

/** Devices' door: provides and exports the facade class. */
@Module({
    imports: [
        RedisModule,
        IdentityAccessModule,
        AuditFacadeModule,
        RegistryModule
    ],
    providers: [
        DeviceGroupLookup,
        {
            provide: 'DEVICE_GROUP_LOOKUP_SLOT',
            useFactory: (instance: DeviceGroupLookup) => {
                setDeviceGroupLookup(instance);
            },
            inject: [DeviceGroupLookup]
        },
        DeviceListCache,
        {
            provide: 'DEVICE_LIST_CACHE_SLOT',
            useFactory: (instance: DeviceListCache) => {
                setDeviceListCache(instance);
            },
            inject: [DeviceListCache]
        },
        BluChildRuntimeHolder,
        {
            provide: 'BLU_CHILD_RUNTIME_HOLDER_SLOT',
            useFactory: (instance: BluChildRuntimeHolder) => {
                setBluChildRuntimeHolder(instance);
            },
            inject: [BluChildRuntimeHolder]
        },
        DevicesFacade,
        DevicesDeviceRpcFacade,
        DevicesBluetoothFacade,
        {provide: DevicesLiveSource, useClass: DevicesLiveSourceAdapter},
        AnomalyMetric,
        DeviceOrgIndex,
        {
            provide: 'DEVICE_ORG_INDEX_SLOT',
            useFactory: (instance: DeviceOrgIndex) => {
                setDeviceOrgIndex(instance);
            },
            inject: [DeviceOrgIndex]
        },
        EventDistributor,
        // Plain function callers reach the distributor through the slot; Nest builds it before any boot step.
        {
            provide: 'EVENT_DISTRIBUTOR_SLOT',
            useFactory: (distributor: EventDistributor) => {
                setEventDistributor(distributor);
            },
            inject: [EventDistributor]
        },
        DeviceMembershipCache,
        {
            provide: 'DEVICE_MEMBERSHIP_CACHE_SLOT',
            useFactory: (instance: DeviceMembershipCache) => {
                setDeviceMembershipCache(instance);
            },
            inject: [DeviceMembershipCache]
        },
        BluAssistConnectionTracker,
        {
            provide: 'BLU_ASSIST_CONNECTION_TRACKER_SLOT',
            useFactory: (instance: BluAssistConnectionTracker) => {
                setBluAssistConnectionTracker(instance);
            },
            inject: [BluAssistConnectionTracker]
        },
        SnapshotStream,
        {
            provide: 'SNAPSHOT_STREAM_SLOT',
            useFactory: (instance: SnapshotStream) => {
                setSnapshotStream(instance);
            },
            inject: [SnapshotStream]
        },
        SensorCaptureStream,
        {
            provide: 'SENSOR_CAPTURE_STREAM_SLOT',
            useFactory: (instance: SensorCaptureStream) => {
                setSensorCaptureStream(instance);
            },
            inject: [SensorCaptureStream]
        },
        DeviceLoadLedger,
        {
            provide: 'DEVICE_LOAD_LEDGER_SLOT',
            useFactory: (instance: DeviceLoadLedger) => {
                setDeviceLoadLedger(instance);
            },
            inject: [DeviceLoadLedger]
        },
        DeviceLoad,
        {
            provide: 'DEVICE_LOAD_SLOT',
            useFactory: (instance: DeviceLoad) => {
                setDeviceLoad(instance);
            },
            inject: [DeviceLoad]
        },
        ConsoleLogFanout,
        {
            provide: 'CONSOLE_LOG_FANOUT_SLOT',
            useFactory: (instance: ConsoleLogFanout) => {
                setConsoleLogFanout(instance);
            },
            inject: [ConsoleLogFanout]
        },
        {provide: DevicesComposerLog, useFactory: composerLog},
        ComposerOwnership,
        {
            provide: 'COMPOSER_OWNERSHIP_SLOT',
            useFactory: (instance: ComposerOwnership) => {
                setComposerOwnership(instance);
            },
            inject: [ComposerOwnership]
        },
        DeviceCollector,
        {
            provide: 'DEVICE_COLLECTOR_SLOT',
            useFactory: (instance: DeviceCollector) => {
                setDeviceCollector(instance);
            },
            inject: [DeviceCollector]
        },
        SensorCapture,
        {
            provide: 'SENSOR_CAPTURE_SLOT',
            useFactory: (instance: SensorCapture) => {
                setSensorCapture(instance);
            },
            inject: [SensorCapture]
        },
        ConfigurationProfilesService,
        DevicesConfigurationProfilesFacade,
        CustomKindGaugeScheduler,
        DeviceLoadReconcileWorker,
        DevicePurgeWorker,
        SensorTotalsScheduler,
        IngestDrainer,
        SnapshotDrainer,
        StatusDrainer,
        DeviceEventDrainer,
        SensorCaptureDrainer,
        BluetoothAutoPromoter,
        DeviceEventLogger,
        DeviceEventStream,
        WriteDeviceEventRow,
        LifetimeQueueService,
        ShellyEvents,
        StatusOverflowStream,
        StatusStream,
        StatusProjection,
        AssignmentComponent,
        DeviceEventComponent,
        ServesComponent,
        TagComponent,
        DeviceComponent,
        EntityComponent,
        GroupComponent,
        KindComponent,
        SensorComponent,
        ComposerRegistry,
        ComposerSeed,
        Capabilities,
        ActionAdapter
    ],
    exports: [
        ActionAdapter,
        ConfigurationProfilesService,
        Capabilities,
        DevicesFacade,
        DevicesDeviceRpcFacade,
        DevicesBluetoothFacade,
        DevicesConfigurationProfilesFacade,
        IngestDrainer,
        SnapshotDrainer,
        StatusDrainer,
        DeviceEventDrainer,
        SensorCaptureDrainer,
        DeviceEventLogger,
        WriteDeviceEventRow,
        LifetimeQueueService,
        ShellyEvents,
        StatusOverflowStream,
        StatusStream,
        StatusProjection
    ]
})
export class DevicesModule {}
