import type {CoverageDecision} from './aiAssistantOperationCoverageData.types';

export interface ReviewedMount extends CoverageDecision {
    path: string;
    expectedCount: number;
}
