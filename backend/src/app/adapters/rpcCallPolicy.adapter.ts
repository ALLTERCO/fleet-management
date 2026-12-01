import {Injectable} from '@nestjs/common';

import {AutomationSourceContext} from '../../modules/automation/application/services/nodeRed/automationSourceContext';
import {assertNodeRedServiceMayCall} from '../../modules/automation/application/services/nodeRed/nodeRedServiceDenylist';
import {
    isProviderSupport,
    logScopeForSender
} from '../../modules/identity-access/application/services/authz/crossOrg';

import type {Caller} from '../../platform/rpc/Caller';
import type {
    RpcAutomationSource,
    RpcCallPolicy,
    RpcCallRequest
} from '../../platform/rpc/types/rpcPorts';
import type {LogScope} from '../../platform/shared/services/logScope';

/** rpc-core's caller rules over cross-organization access and Node-RED. */
@Injectable()
export class RpcCallPolicyAdapter implements RpcCallPolicy {
    public constructor(
        private readonly automationSourceContext: AutomationSourceContext
    ) {}

    public assertMayCall(sender: Caller, call: RpcCallRequest): void {
        assertNodeRedServiceMayCall(sender, call);
    }

    public isProviderSupport(sender: Caller): boolean {
        return isProviderSupport(sender);
    }

    public logScopeFor(sender: Caller): LogScope | null | undefined {
        return logScopeForSender(sender);
    }

    public currentAutomationSource(): RpcAutomationSource | undefined {
        return this.automationSourceContext.currentAutomationSource();
    }
}
