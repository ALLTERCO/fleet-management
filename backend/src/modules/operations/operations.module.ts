import {Module} from '@nestjs/common';

import {WebModule} from '../../platform/web/web.module';
import {AutomationModule} from '../automation/automation.module';
import {DevicesModule} from '../devices/devices.module';
import {DevicesEntityCapabilitiesFacade} from '../devices/public/facade/devices.entityCapabilities.facade';
import {DevicesEventsFacade} from '../devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '../devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '../devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '../devices/public/facade/devices.reportRead.facade';
import {EnergyModule} from '../energy/energy.module';
import {EnergyOperationsFacade} from '../energy/public/facade/energy.operations.facade';
import {IdentityAccessScopeReadFacade} from '../identity-access/public/facade/identityAccess.scopeRead.facade';
import {VirtualDevicesModule} from '../virtual-devices/virtual-devices.module';
import {RelationshipRepository} from './adapters/repositories/deviceRelationships/relationshipRepository';
import FleetComponent from './application/services/component/FleetComponent';
import OperationsComponent from './application/services/component/OperationsComponent';
import SystemComponent from './application/services/component/SystemComponent';
import {DeviceRelationshipsService} from './application/services/deviceRelationships';
import {NodeRedRelationships} from './application/services/deviceRelationships/nodeRedRelationships';
import {OperationsFacade} from './public/facade/operations.facade';

/** Operations' door: provides and exports the facade class; builds the operations RPC component. */
@Module({
    imports: [
        AutomationModule,
        DevicesModule,
        EnergyModule,
        VirtualDevicesModule,
        WebModule
    ],
    providers: [
        EnergyOperationsFacade,
        IdentityAccessScopeReadFacade,
        DevicesEntityCapabilitiesFacade,
        DevicesEventsFacade,
        DevicesReadsFacade,
        DevicesRegistryFacade,
        DevicesReportReadFacade,
        OperationsFacade,
        OperationsComponent,
        DeviceRelationshipsService,
        RelationshipRepository,
        NodeRedRelationships,
        FleetComponent,
        SystemComponent
    ],
    exports: [OperationsFacade]
})
export class OperationsModule {}
