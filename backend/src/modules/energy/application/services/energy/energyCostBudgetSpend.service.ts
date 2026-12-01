import {Injectable} from '@nestjs/common';
import {
    billingPeriodBounds,
    billingPeriodIndexAt
} from '@platform/shared/services/reportPeriod';

import {defaultEnergyRepository} from '../../../adapters/repositories/energyRepository';
import {priceSlices} from '../../utils/energyCostBudgetSpend.util';
import {
    publicIncompleteRanges,
    readOpenRangePage
} from '../ports/reportCompleteness.slot';
import {CostDayRead} from './costDayRead';

import type {
    CostBudgetPeriod,
    CostBudgetSpend,
    CostBudgetSpendConfig
} from '../../../public/types/energy.costBudgetSpend.types';
import type {CostBudgetSpendDeps} from '../../types/energyCostBudgetSpend.types';

export function currentCostBudgetPeriod(
    now: Date,
    config: CostBudgetSpendConfig
): CostBudgetPeriod {
    const index = billingPeriodIndexAt(now, config.timeZone, config.billingDay);
    // Period to date: the period's own opening, truncated at now.
    return {
        from: billingPeriodBounds(index, config.billingDay, config.timeZone)
            .from,
        to: now
    };
}

/** What EnergyCostBudgetSpend offers its takers. */
interface EnergyCostBudgetSpendContract
    extends Pick<EnergyCostBudgetSpend, 'readActualCostBudgetSpend'> {}

@Injectable()
export class EnergyCostBudgetSpend implements EnergyCostBudgetSpendContract {
    public constructor(private readonly costDayRead: CostDayRead) {}

    /** No fallback tariff invented; months split because the pricing path caps at 30 days */
    public async readActualCostBudgetSpend(
        organizationId: string,
        device: {id: number; shellyID: string},
        now: Date,
        config: CostBudgetSpendConfig,
        deps: CostBudgetSpendDeps = {}
    ): Promise<CostBudgetSpend | null> {
        const period = currentCostBudgetPeriod(now, config);
        if (period.to <= period.from) return null;
        const repo = deps.repo ?? (await defaultEnergyRepository());
        const calculate =
            deps.calculatePricing ??
            this.costDayRead.priceEnergyQueryFromStore.bind(this.costDayRead);
        const priced = await priceSlices({
            calculate,
            repo,
            organizationId,
            device,
            period
        });
        if (priced === null) return null;

        if (priced.currency !== config.currency) {
            throw new Error(
                `cost budget currency ${config.currency} does not match tariff currency ${priced.currency ?? 'unconfigured'}`
            );
        }
        // One capped read for the whole period; both counter tags are priced, so the tag rule keeps all.
        const gaps = await readOpenRangePage(repo, {
            ids: [device.id],
            ...period
        });
        return {
            actualCost: +priced.actualCost.toFixed(2),
            currency: priced.currency,
            period,
            incompleteRanges: publicIncompleteRanges(gaps.ranges, {
                [device.id]: device.shellyID
            }),
            incompleteRangeCount: gaps.totalCount
        };
    }
}
