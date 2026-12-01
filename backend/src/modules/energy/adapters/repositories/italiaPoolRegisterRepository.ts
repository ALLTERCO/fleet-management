import {Injectable} from '@nestjs/common';

import {
    policyOf,
    rowOf
} from '../../application/utils/energyItaliaPoolRegisterRepository.util';

import type {ItaliaPoolChemistryPolicy} from '@contracts/operations';
import type {ItaliaPoolRegisterRow} from '../../application/types/energyItaliaPoolRegisterRepository.types';
import type {SensorDbCaller as DbCaller} from '../../application/types/energySensorRepository.types';

export interface ItaliaPoolRegisterRepositoryDeps {
    callDb: DbCaller;
}

@Injectable()
export class ItaliaPoolRegisterRepository {
    readonly #deps: ItaliaPoolRegisterRepositoryDeps;

    constructor(deps: ItaliaPoolRegisterRepositoryDeps) {
        this.#deps = deps;
    }

    async listPolicies(
        organizationId: string
    ): Promise<ItaliaPoolChemistryPolicy[]> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_chemistry_policy_list',
            {p_organization_id: organizationId}
        );
        return (result?.rows ?? [])
            .map((row) => policyOf(row))
            .filter(
                (policy): policy is ItaliaPoolChemistryPolicy => policy !== null
            );
    }

    async upsertPolicy(input: {
        organizationId: string;
        policy: ItaliaPoolChemistryPolicy;
    }): Promise<ItaliaPoolChemistryPolicy | null> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_chemistry_policy_upsert',
            {
                p_organization_id: input.organizationId,
                p_pool_id: input.policy.poolId,
                p_site_id: input.policy.siteId,
                p_policy: input.policy
            }
        );
        return policyOf(result?.rows?.[0]);
    }

    async deletePolicy(
        organizationId: string,
        poolId: string
    ): Promise<boolean> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_chemistry_policy_delete',
            {p_organization_id: organizationId, p_pool_id: poolId}
        );
        const row = result?.rows?.[0] as Record<string, unknown> | undefined;
        return row?.fn_italia_pool_chemistry_policy_delete === true;
    }

    async upsert(input: {
        organizationId: string;
        siteId: number;
        poolId: string;
        date: string;
        entry: string;
        value: number | string;
        acceptedBy: string | null;
    }): Promise<ItaliaPoolRegisterRow | null> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_register_entry_upsert',
            {
                p_organization_id: input.organizationId,
                p_site_id: input.siteId,
                p_pool_id: input.poolId,
                p_register_date: input.date,
                p_entry: input.entry,
                p_value: input.value,
                p_accepted_by: input.acceptedBy
            }
        );
        return rowOf(result?.rows?.[0]);
    }

    async list(input: {
        organizationId: string;
        siteId: number;
        poolId: string;
        from: string;
        to: string;
    }): Promise<ItaliaPoolRegisterRow[]> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_register_entry_list',
            {
                p_organization_id: input.organizationId,
                p_site_id: input.siteId,
                p_pool_id: input.poolId,
                p_from: input.from,
                p_to: input.to
            }
        );
        return (result?.rows ?? [])
            .map(rowOf)
            .filter((row): row is ItaliaPoolRegisterRow => row !== null);
    }

    async delete(input: {
        organizationId: string;
        siteId: number;
        poolId: string;
        date: string;
        entry: string;
    }): Promise<boolean> {
        const result = await this.#deps.callDb(
            'organization.fn_italia_pool_register_entry_delete',
            {
                p_organization_id: input.organizationId,
                p_site_id: input.siteId,
                p_pool_id: input.poolId,
                p_register_date: input.date,
                p_entry: input.entry
            }
        );
        const row = result?.rows?.[0] as Record<string, unknown> | undefined;
        return row?.fn_italia_pool_register_entry_delete === true;
    }
}
