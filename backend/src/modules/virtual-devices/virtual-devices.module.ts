import {Module} from '@nestjs/common';

import {RedisModule} from '../../platform/redis/redis.module';
import {DevicesModule} from '../devices/devices.module';
import {DevicesEventsFacade} from '../devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '../devices/public/facade/devices.registry.facade';
import {IdentityAccessModule} from '../identity-access/identity-access.module';
import {VirtualDeviceManifestRepository} from './adapters/repositories/virtualDevice/manifestRepository';
import VirtualComponent from './application/services/component/VirtualComponent';
import VirtualDeviceComponent from './application/services/component/VirtualDeviceComponent';
import VirtualMetaComponent from './application/services/component/VirtualMetaComponent';
import {BluetoothProvenance} from './application/services/virtualDevice/bluetoothProvenance';
import {BluetoothProvenanceRetention} from './application/services/virtualDevice/bluetoothProvenanceRetention';
import {BluetoothStatusRouteCache} from './application/services/virtualDevice/bluetoothStatusRouteCache';
import {BluetoothTelemetryArbiter} from './application/services/virtualDevice/bluetoothTelemetryArbiter';
import {BluetoothTelemetryRouter} from './application/services/virtualDevice/bluetoothTelemetryRouter';
import {VirtualDeviceCommandRouter} from './application/services/virtualDevice/commandRouter';
import {HistoryProjection} from './application/services/virtualDevice/historyProjection';
import {VirtualProjectionRouteCache} from './application/services/virtualDevice/virtualProjectionRouteCache';
import {VirtualDeviceProfileSeeder} from './application/services/virtualDeviceProfileSeeder';
import {BluetoothNullPorts} from './application/services/virtualDevicesBluetoothNullPorts.service';
import {VirtualDevicesFacade} from './public/facade/virtualDevices.facade';
import {VirtualDevicesReadsFacade} from './public/facade/virtualDevices.reads.facade';

export {setVirtualDevicesNodeRedGuard} from './application/services/ports/nodeRedGuard.slot';
export {setVirtualDevicesVisualAssets} from './application/services/ports/visualAssets.slot';
export {VirtualDevicesNodeRedGuard} from './public/ports/virtualDevices.nodeRedGuard.port';
export {VirtualDevicesVisualAssets} from './public/ports/virtualDevices.visualAssets.port';

/**
 * Virtual devices' door: provides and exports the facade class; also runs the BLU provenance retention worker,
 * provides the RPC component with its manifest repository, and exports the system profile seeder for app's boot step.
 */
@Module({
    imports: [RedisModule, DevicesModule, IdentityAccessModule],
    providers: [
        DevicesEventsFacade,
        DevicesRegistryFacade,
        BluetoothNullPorts,
        VirtualDevicesFacade,
        VirtualDevicesReadsFacade,
        BluetoothProvenanceRetention,
        VirtualDeviceManifestRepository,
        VirtualDeviceProfileSeeder,
        VirtualDeviceComponent,
        BluetoothStatusRouteCache,
        BluetoothTelemetryArbiter,
        BluetoothTelemetryRouter,
        BluetoothProvenance,
        VirtualProjectionRouteCache,
        HistoryProjection,
        VirtualComponent,
        VirtualMetaComponent,
        VirtualDeviceCommandRouter
    ],
    exports: [
        VirtualDevicesFacade,
        VirtualDevicesReadsFacade,
        VirtualDeviceProfileSeeder,
        BluetoothStatusRouteCache,
        BluetoothTelemetryRouter,
        BluetoothProvenance,
        VirtualProjectionRouteCache,
        HistoryProjection,
        VirtualDeviceCommandRouter
    ]
})
export class VirtualDevicesModule {}
