export interface BillActual {
    periodStart: string;
    periodEnd: string;
    actualCost: number;
    currency: string;
    utilityAccountId: string | null;
    meterIdentifier: string | null;
    servicePointIdentifier: string | null;
}

export interface BillActualEntry extends BillActual {
    id: number;
}

export interface BillRow {
    id: number | string;
    period_start: string;
    period_end: string;
    actual_cost: number | string;
    currency: string;
    utility_account_id: string | null;
    meter_identifier: string | null;
    service_point_identifier: string | null;
}
