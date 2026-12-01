import {Injectable} from '@nestjs/common';

import {AutomationSourceContext} from '../../modules/automation/application/services/nodeRed/automationSourceContext';
import * as ServiceIdentity from '../../modules/automation/application/utils/nodeRed/serviceIdentity.utils';

import type {NodeRedSender} from '../../modules/audit/audit.module';
import type {AutomationSource} from '../../modules/audit/public/types/audit.types';
import type {Caller} from '../../platform/rpc/Caller';

/** Audit's Node-RED sender port over automation's service identity and flow source. */
@Injectable()
export class AuditNodeRedSenderAdapter implements NodeRedSender {
    public constructor(
        private readonly automationSourceContext: AutomationSourceContext
    ) {}

    public isNodeRedServiceSender(sender: Caller): boolean {
        return ServiceIdentity.isNodeRedServiceSender(sender);
    }

    public currentAutomationSource(): AutomationSource | undefined {
        return this.automationSourceContext.currentAutomationSource();
    }
}
