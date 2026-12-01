import {isFlowTab} from './automationFlowCatalog.util';

export function countTabs(payload: unknown): number {
    const flows = (payload as {flows?: unknown})?.flows;
    if (!Array.isArray(flows)) {
        throw new TypeError('Node-RED returned an invalid flow response');
    }
    return flows.filter(
        (record) => typeof record === 'object' && record && isFlowTab(record)
    ).length;
}
