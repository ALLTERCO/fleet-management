// Other modules' Node-RED flow reader: forwards to Flows; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {Flows} from '../../application/services/nodeRed/flows';

import type {FlowsPayload} from '../../application/types/automationFlowClient.types';
import type {NodeRedFlow} from '../types/automation.nodeRed.types';

/** Node-RED flows as automations, for modules that report on them. */
@Injectable()
export class AutomationFlowsFacade {
    public constructor(private readonly flows: Flows) {}

    /** Tabs of a Node-RED flow set, as automations. */
    public summarizeFlowSet(payload: FlowsPayload): NodeRedFlow[] {
        return this.flows.summarizeFlowSet(payload);
    }
}
