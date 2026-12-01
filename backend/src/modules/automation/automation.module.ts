import {AuditFacadeModule} from '@modules/audit/public/auditFacade.module';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {Module} from '@nestjs/common';
import {RedisModule} from '@platform/redis/redis.module';
import {RegistryModule} from '@platform/rpc/rpc-core.module';

import {AutomationScheduleRpc} from './api/rpc/automationSchedule.rpc';
import {AutomationScopedRpc} from './api/rpc/automationScoped.rpc';
import {AutomationVariablesRpc} from './api/rpc/automationVariables.rpc';
import {AutomationEditorNullPortsService} from './application/services/automationEditorNullPorts.service';
import {AutomationComponent} from './application/services/component/automationComponent';
import {ActivityStore} from './application/services/nodeRed/activityStore';
import {AutomationScopedApiService} from './application/services/nodeRed/automationScopedApi.service';
import {AutomationSourceContext} from './application/services/nodeRed/automationSourceContext';
import {EditorSession} from './application/services/nodeRed/editorSession';
import {FlowCache} from './application/services/nodeRed/flowCache';
import {FlowCatalog} from './application/services/nodeRed/flowCatalog';
import {FlowRecipe} from './application/services/nodeRed/flowRecipe';
import {FlowScopeMembers} from './application/services/nodeRed/flowScopeMembers';
import {Flows} from './application/services/nodeRed/flows';
import {NodeRedFlowClient} from './application/services/nodeRed/nodeRedFlowClient';
import {NodeRedServiceDenylist} from './application/services/nodeRed/nodeRedServiceDenylist';
import {NodeRedStatusProbe} from './application/services/nodeRed/nodeRedStatusProbe';
import {OrgLock} from './application/services/nodeRed/orgLock';
import {
    defaultDeps,
    ScopedAutomationService
} from './application/services/nodeRed/scopedAutomationService';
import {AutomationScheduleService} from './application/services/schedule/automationSchedule.service';
import {AutomationVariablesService} from './application/services/variables/automationVariables.service';
import {SCOPED_AUTOMATION_SERVICE_DEPS} from './application/utils/automationScopedAutomation.util';
import {EditorTunnels} from './application/utils/nodeRed/editorTunnels';
import {AutomationFacade} from './public/facade/automation.facade';
import {AutomationFlowsFacade} from './public/facade/automation.flows.facade';
import {AutomationNodeRedRelationshipsFacade} from './public/facade/automation.nodeRedRelationships.facade';

export {
    SCHEDULE_RPC,
    SCOPED_AUTOMATION_RPC,
    VARIABLES_RPC
} from './api/dto/automationRpc.dto';

/** Automation's door: provides and exports the facade class, the relay check the web start takes, the editor sessions, the editor tunnels the proxy routes take, the status probe and the automation source context; provides the RPC components and what they take. */
@Module({
    imports: [
        RedisModule,
        AuditFacadeModule,
        IdentityAccessModule,
        RegistryModule
    ],
    providers: [
        DevicesEventsFacade,
        DevicesReadsFacade,
        DevicesRegistryFacade,
        AutomationEditorNullPortsService,
        AutomationFacade,
        AutomationFlowsFacade,
        AutomationNodeRedRelationshipsFacade,
        NodeRedServiceDenylist,
        AutomationSourceContext,
        EditorTunnels,
        EditorSession,
        ActivityStore,
        NodeRedFlowClient,
        FlowCache,
        FlowCatalog,
        FlowRecipe,
        Flows,
        FlowScopeMembers,
        OrgLock,
        NodeRedStatusProbe,
        AutomationComponent,
        {provide: SCOPED_AUTOMATION_SERVICE_DEPS, useValue: defaultDeps},
        ScopedAutomationService,
        AutomationScopedApiService,
        AutomationScopedRpc,
        AutomationScheduleService,
        AutomationScheduleRpc,
        AutomationVariablesService,
        AutomationVariablesRpc
    ],
    exports: [
        AutomationFacade,
        AutomationFlowsFacade,
        AutomationNodeRedRelationshipsFacade,
        NodeRedServiceDenylist,
        EditorSession,
        EditorTunnels,
        NodeRedStatusProbe,
        AutomationSourceContext,
        FlowCache,
        FlowCatalog,
        Flows,
        FlowScopeMembers,
        OrgLock
    ]
})
export class AutomationModule {}
