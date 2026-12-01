import type {AutomationGraphPageItem} from '@contracts/automation';
import type {
    FlowRecord,
    NodeRedNodeDefinitions
} from './automationNodeDefinitions.types';

export interface NodeRedGraphIssue {
    code: string;
    path: string;
    message: string;
}

export interface NodeRedGraphValidationContext {
    installedNodeTypes: ReadonlySet<string>;
    knownSubflowIds?: ReadonlySet<string>;
    knownConfigurationRecords?: readonly FlowRecord[];
    nodeDefinitions?: NodeRedNodeDefinitions | null;
}

export interface NodeRedGraphPage {
    items: AutomationGraphPageItem[];
    offset: number;
    total: number;
}
