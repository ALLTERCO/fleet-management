import {type QueryTxClient} from '@platform/database/PostgresProvider';

import type {EnergyMeterRole, EnergyUtilityType} from '@contracts/energy';

export interface ImpactWithQueryParams {
    query: QueryTxClient['query'];
    organizationId: string;
    meterId: number;
    from: string;
    to: string | null;
}

export interface MeaningRow {
    meter_id: number | string;
    revision: number | string;
    effective_from: unknown;
    effective_to: unknown;
    role: EnergyMeterRole;
    kind_id: string | null;
}

export interface ReviewQueueRow extends MeaningRow {
    name: string;
    utility_type: EnergyUtilityType;
    energy_source: string | null;
    confidence: number | string;
    point_domains: unknown;
    point_tags: unknown;
    topology: unknown;
}
