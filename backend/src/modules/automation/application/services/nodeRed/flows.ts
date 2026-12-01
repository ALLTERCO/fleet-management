// Pure functions from one flow set to the next, so a change can be shown to a human and then deployed.

import {Injectable} from '@nestjs/common';

import {isFlowTab} from '../../utils/automationFlowCatalog.util';
import {
    directScopeDevices,
    nodeTargetScope
} from '../../utils/nodeRed/flowDeviceIds.utils';
import {FlowCatalog} from './flowCatalog';

import type {NodeRedFlow} from '../../../public/types/automation.nodeRed.types';
import type {FlowsPayload} from '../../types/automationFlowClient.types';
import type {
    NodeTargetScope,
    ScopeResolver
} from '../../types/automationFlowDeviceIds.types';
import type {FlowRecord} from '../../types/automationNodeDefinitions.types';

/** What Flows offers its takers. */
interface FlowsContract
    extends Pick<Flows, 'actingNodeScopes' | 'summarizeFlowSet'> {}

@Injectable()
export class Flows implements FlowsContract {
    public constructor(private readonly catalog: FlowCatalog) {}

    private flowDeviceIds(input: {
        inside: readonly FlowRecord[];
        resolve: ScopeResolver;
    }): string[] {
        const ids = this.actingNodeScopes(input.inside).flatMap(input.resolve);
        return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
    }

    /** What each acting Fleet Manager node reaches, before expansion. */
    actingNodeScopes(records: readonly FlowRecord[]): NodeTargetScope[] {
        return records
            .filter((record) =>
                this.catalog.isActingFleetManagerNode(record.type)
            )
            .map(nodeTargetScope);
    }

    /** Tabs as automations; the resolver decides how far scopes expand. */
    summarizeFlowSet(
        payload: FlowsPayload,
        resolve: ScopeResolver = directScopeDevices
    ): NodeRedFlow[] {
        const records = Flows.payloadRecords(payload);
        return records.filter(isFlowTab).map((tab) => {
            const id = String(tab.id ?? '');
            const inside = records.filter((record) => record.z === id);
            return {
                id,
                label: String(tab.label ?? id),
                disabled: tab.disabled === true,
                nodeCount: inside.length,
                usesFleetManager: inside.some((record) =>
                    this.catalog.isFleetManagerNode(record.type)
                ),
                deviceIds: this.flowDeviceIds({inside, resolve})
            };
        });
    }

    private static payloadRecords(payload: FlowsPayload): FlowRecord[] {
        return Array.isArray(payload?.flows) ? payload.flows : [];
    }
}

/** Only the tab's own `disabled` changes; rewriting per-node disables would undo choices made inside the flow. */
export function withFlowEnabled(
    records: readonly FlowRecord[],
    flowId: string,
    enabled: boolean
): FlowRecord[] {
    return records.map((record) =>
        isFlowTab(record) && record.id === flowId
            ? {...record, disabled: !enabled}
            : record
    );
}

/** The nodes go too: orphans keep loading and are invisible in the editor; config nodes belong to no tab and stay. */
export function withoutFlow(
    records: readonly FlowRecord[],
    flowId: string
): FlowRecord[] {
    return records.filter(
        (record) =>
            !(isFlowTab(record) && record.id === flowId) && record.z !== flowId
    );
}
