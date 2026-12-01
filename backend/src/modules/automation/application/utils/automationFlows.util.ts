import type {NodeRedFlow} from '../../public/types/automation.nodeRed.types';

export function findFlow(
    flows: readonly NodeRedFlow[],
    flowId: string
): NodeRedFlow | undefined {
    return flows.find((flow) => flow.id === flowId);
}

/** The sentence a human approves. Says if it can be undone. */
export function describeFlowChange(
    change: 'enable' | 'disable' | 'delete',
    flow: NodeRedFlow | undefined,
    flowId: string
): string {
    const name = flow ? `"${flow.label}"` : `automation ${flowId}`;
    const reach = flow?.usesFleetManager
        ? ' It drives Fleet Manager devices.'
        : '';
    if (change === 'disable') {
        return `Switch off the automation ${name}. It stops running until someone switches it back on.${reach}`;
    }
    if (change === 'enable') {
        return `Switch on the automation ${name}. It starts running immediately.${reach}`;
    }
    return `Delete the automation ${name}. Its wiring is gone and Fleet Manager cannot bring it back.${reach}`;
}
