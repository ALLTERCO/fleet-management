import type {
    EnergyGetResetAuditParams,
    EnergyResetAuditRow
} from '@contracts/energy';

export type ResetAuditFetcher = (
    params: EnergyGetResetAuditParams
) => Promise<EnergyResetAuditRow[]>;
