import {AlertsNotificationsStatesFacade} from '@modules/alerts-notifications/public/facade/alertsNotifications.states.facade';
import {AutomationModule} from '@modules/automation/automation.module';
import {DeviceConnectionModule} from '@modules/device-connection/device-connection.module';
import {IdentityAccessCallersFacade} from '@modules/identity-access/public/facade/identityAccess.callers.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {OrganizationFacade} from '@modules/organization/public/facade/organization.facade';
import {Module} from '@nestjs/common';
import {RedisModule} from '@platform/redis/redis.module';
import {WebModule} from '@platform/web/web.module';

import {AiAssistantMcpApprovalPermission} from './api/permissions/aiAssistantMcpApproval.permission';
import {AiAssistantMcpApprovalRpc} from './api/rpc/aiAssistantMcpApproval.rpc';
import {AgentOperate} from './application/services/ai/agentOperate';
import {JournalDebugRefresh} from './application/services/ai/aiAssistantJournalDebugRefresh.service';
import {AiAssistantMcpApprovalAccessService} from './application/services/ai/aiAssistantMcpApprovalAccess.service';
import {McpNullPorts} from './application/services/ai/aiAssistantMcpNullPorts.service';
import {McpRedisPorts} from './application/services/ai/aiAssistantMcpRedisPorts.service';
import {EventJournal} from './application/services/ai/eventJournal';
import {EventJournalDebug} from './application/services/ai/eventJournalDebug';
import {FleetDocsMcp} from './application/services/ai/fleetDocsMcp';
import {LiveRpcExecutor} from './application/services/ai/liveRpcExecutor';
import {LiveTools} from './application/services/ai/liveTools';
import {McpApprovals} from './application/services/ai/mcpApprovals';
import {McpCorrelation} from './application/services/ai/mcpCorrelation';
import {McpGovernance} from './application/services/ai/mcpGovernance';
import {McpInputRequests} from './application/services/ai/mcpInputRequests';
import {McpMetrics} from './application/services/ai/mcpMetrics';
import {McpPolicy} from './application/services/ai/mcpPolicy';
import {McpRoutineMode} from './application/services/ai/mcpRoutineMode';
import {McpSessions} from './application/services/ai/mcpSessions';
import {McpTenantPolicy} from './application/services/ai/mcpTenantPolicy';
import {MethodDiscovery} from './application/services/ai/methodDiscovery';
import {NodeRedFlows} from './application/services/ai/nodeRed';
import {OperationCoverage} from './application/services/ai/operationCoverage';
import {McpOperationRecovery} from './application/services/ai/operationRecovery';
import {Situation} from './application/services/ai/situation';
import {WorkflowDiscovery} from './application/services/ai/workflowDiscovery';
import {OperationCoverageData} from './application/utils/ai/operationCoverageData';
import {AiAssistantFacade} from './public/facade/aiAssistant.facade';

export {MCP_APPROVAL_RPC} from './api/dto/aiAssistantRpc.dto';

/** AI assistant's door: the facade class, and the MCP pieces the app's /mcp routes take. */
@Module({
    imports: [AutomationModule, DeviceConnectionModule, RedisModule, WebModule],
    providers: [
        AiAssistantFacade,
        AlertsNotificationsStatesFacade,
        IdentityAccessCallersFacade,
        IdentityAccessFacade,
        OrganizationFacade,
        EventJournal,
        EventJournalDebug,
        JournalDebugRefresh,
        McpOperationRecovery,
        LiveRpcExecutor,
        McpSessions,
        Situation,
        McpApprovals,
        McpNullPorts,
        McpRedisPorts,
        McpRoutineMode,
        McpGovernance,
        McpMetrics,
        McpInputRequests,
        McpPolicy,
        McpTenantPolicy,
        OperationCoverageData,
        OperationCoverage,
        LiveTools,
        MethodDiscovery,
        WorkflowDiscovery,
        AgentOperate,
        FleetDocsMcp,
        McpCorrelation,
        NodeRedFlows,
        AiAssistantMcpApprovalAccessService,
        AiAssistantMcpApprovalPermission,
        AiAssistantMcpApprovalRpc
    ],
    exports: [
        AiAssistantFacade,
        EventJournal,
        EventJournalDebug,
        LiveRpcExecutor,
        McpSessions,
        FleetDocsMcp,
        AgentOperate,
        McpMetrics,
        McpInputRequests,
        McpCorrelation,
        McpTenantPolicy
    ]
})
export class AiAssistantModule {}
