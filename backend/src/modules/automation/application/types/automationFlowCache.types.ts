import type {FlowRecord} from './automationNodeDefinitions.types';

export interface CachedFlows {
    /** False when Node-RED could not be read; records is then empty. */
    ok: boolean;
    records: FlowRecord[];
}
