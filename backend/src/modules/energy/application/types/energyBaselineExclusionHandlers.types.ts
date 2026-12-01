import type {AuditLogEntry} from '@modules/audit/public/types/audit.types';
import type {Caller} from '@platform/rpc/Caller';
import type {
    BaselineExclusionChange,
    BaselineExclusionRow,
    SaveBaselineExclusionDbParams
} from './energyBaselineExclusionRepository.types';

interface BaselineExclusionRepoSeam {
    list(organizationId: string): Promise<BaselineExclusionRow[]>;
    save(
        params: SaveBaselineExclusionDbParams
    ): Promise<BaselineExclusionChange | null>;
    remove(
        id: number,
        organizationId: string
    ): Promise<BaselineExclusionRow | null>;
}

export interface BaselineExclusionHandlerDeps {
    sender: Caller;
    repo: BaselineExclusionRepoSeam;
    audit(entry: AuditLogEntry): void;
}
