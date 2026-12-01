import type {BaselineExclusionRow} from './energyBaselineExclusionRepository.types';

export interface BaselineExclusionAuditChange {
    method: 'energy.savebaselineexclusion' | 'energy.deletebaselineexclusion';
    action: 'create' | 'update' | 'delete';
    organizationId: string;
    username: string;
    before: BaselineExclusionRow | null;
    after: BaselineExclusionRow | null;
}
