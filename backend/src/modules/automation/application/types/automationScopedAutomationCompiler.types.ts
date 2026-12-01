import type {FlowRecord} from './automationNodeDefinitions.types';

export interface CompiledScopedAutomation {
    flowId: string;
    records: FlowRecord[];
}
