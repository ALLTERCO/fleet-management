// Read-only Node-RED view; changes go via automation.SetEnabled/Delete for permission and audit

import {AutomationFacade} from '@modules/automation/public/facade/automation.facade';
import {AutomationFlowsFacade} from '@modules/automation/public/facade/automation.flows.facade';
import {Injectable} from '@nestjs/common';

import type {NodeRedFlow} from '@modules/automation/public/types/automation.nodeRed.types';

export type {NodeRedFlow};

interface NodeRedFlowsResult {
    flows: NodeRedFlow[];
    /** Present when there is nothing to report and the reason is not "empty". */
    note?: string;
}

type FlowsFetcher = () => Promise<
    Parameters<AutomationFlowsFacade['summarizeFlowSet']>[0]
>;

/** What NodeRedFlows offers its takers. */
interface NodeRedFlowsContract
    extends Pick<
        NodeRedFlows,
        'nodeRedAvailable' | 'listNodeRedFlows' | 'summarizeFlows'
    > {}

@Injectable()
export class NodeRedFlows implements NodeRedFlowsContract {
    public constructor(
        private readonly automationFacade: AutomationFacade,
        private readonly flowsFacade: AutomationFlowsFacade
    ) {}

    public nodeRedAvailable(): boolean {
        return this.automationFacade.nodeRedAvailable();
    }

    // available is a parameter because tuning.nodeRed.enabled resolves once at load
    public async listNodeRedFlows(
        fetchFlows: FlowsFetcher,
        available: boolean = this.nodeRedAvailable()
    ): Promise<NodeRedFlowsResult> {
        // Say whether Node-RED is absent: empty flows there must not read as vanished automations
        if (!available) {
            return {
                flows: [],
                note: 'Node-RED is not installed or not enabled on this Fleet Manager.'
            };
        }
        return {
            flows: this.flowsFacade.summarizeFlowSet(await fetchFlows())
        };
    }

    /** What the automations do, not how many nodes they hold. */
    public summarizeFlows(flows: readonly NodeRedFlow[]): string {
        if (flows.length === 0) return 'There are no automations in Node-RED.';
        return flows
            .map((flow) => {
                const state = flow.disabled ? ' (switched off)' : '';
                const reach = flow.usesFleetManager
                    ? ', drives Fleet Manager devices'
                    : '';
                return `"${flow.label}"${state}: ${flow.nodeCount} nodes${reach}`;
            })
            .join('; ');
    }
}
