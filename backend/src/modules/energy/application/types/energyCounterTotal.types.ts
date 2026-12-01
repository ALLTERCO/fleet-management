import type {
    BillQuoteCounterDirection,
    BillQuoteCounterEnergy
} from '@contracts/bill';

export interface CounterDirectionTotals {
    section: BillQuoteCounterDirection;
    held: boolean;
    /** Line quantities added to the minute total, in the billed unit. */
    quantityDelta: number;
    /** Part of quantityDelta with no priced window to split by. */
    unpricedDelta: number;
    /** Money of the priced part of the lines. */
    amountDelta: number;
}

export interface CounterPricing {
    status: 'priced' | 'partial' | 'unconfigured';
    currency: string | null;
    consumptionQuantity: number;
    coveredConsumptionQuantity: number;
    unpricedConsumptionQuantity: number;
    returnedQuantity: number;
    energyCost: number | null;
    coveredEnergyCost: number;
    exportCredit: number | null;
}

export interface CounterBillTotals {
    quantity: number | null;
    pricedQuantity: number | null;
    unpricedQuantity: number | null;
    usageCharge: number | null;
    coveredUsageCharge: number | null;
    returnedQuantity: number | null;
    exportCredit: number | null;
    counterEnergy: BillQuoteCounterEnergy;
    /** Missing bill determinants, by stable code. */
    holds: Array<{code: string; message: string}>;
}
