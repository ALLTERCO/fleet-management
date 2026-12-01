import type {EnergyQueryTag} from '@contracts/energy';
import type {
    PriceSliceParams,
    PriceSlicesParams,
    PricingCalculator
} from '../types/energyCostBudgetSpend.types';

const MAX_PRICING_RANGE_MS = 30 * 24 * 60 * 60 * 1000;

const COST_BUDGET_TAGS: readonly EnergyQueryTag[] = [
    'total_act_energy',
    'total_act_ret_energy'
];

function priceSlice({
    calculate,
    repo,
    organizationId,
    device,
    from,
    to
}: PriceSliceParams): ReturnType<PricingCalculator> {
    return calculate(
        {
            from: from.toISOString(),
            to: to.toISOString(),
            tags: [...COST_BUDGET_TAGS],
            commodity: 'electricity',
            electricalSource: 'ac_mains',
            devices: [device.shellyID],
            pricing: {}
        },
        {
            getOrganizationId: () => organizationId,
            hasCrudPermission: () => true
        },
        repo,
        {
            internalIds: [device.id],
            idMap: {[device.id]: device.shellyID}
        }
    );
}

/** Prices the period in slices; null when any slice is not priced. */
export async function priceSlices({
    calculate,
    repo,
    organizationId,
    device,
    period
}: PriceSlicesParams): Promise<{
    actualCost: number;
    currency: string | null;
} | null> {
    let cursor = period.from;
    let actualCost = 0;
    let resolvedCurrency: string | null = null;

    while (cursor < period.to) {
        const end = new Date(
            Math.min(
                period.to.getTime(),
                cursor.getTime() + MAX_PRICING_RANGE_MS
            )
        );
        const pricing = await priceSlice({
            calculate,
            repo,
            organizationId,
            device,
            from: cursor,
            to: end
        });
        if (
            pricing.status !== 'priced' ||
            pricing.energyCost === null ||
            pricing.currency === null
        ) {
            return null;
        }
        if (
            resolvedCurrency !== null &&
            pricing.currency !== resolvedCurrency
        ) {
            throw new Error(
                `cost budget period crosses tariff currencies ${resolvedCurrency} and ${pricing.currency}`
            );
        }
        resolvedCurrency = pricing.currency;
        actualCost += pricing.energyCost;
        cursor = end;
    }
    return {actualCost, currency: resolvedCurrency};
}
