// Pure text helpers for the energy report's TENANT rows.

import type {
    TenantBillingRow,
    TenantDemandAllocationMethod
} from './tenantBilling';

export function tenantBillingNotes(
    row: TenantBillingRow,
    demandMethod: TenantDemandAllocationMethod,
    symbol: string,
    fractionDigits: number
): string {
    const parts = [
        'Tenant-meter allocation by cost center',
        `measured energy ${symbol}${row.energyCost.toFixed(fractionDigits)}`
    ];
    if (row.standingCharge !== 0) {
        parts.push(
            `standing/fixed ${symbol}${row.standingCharge.toFixed(
                fractionDigits
            )} by imported-kWh share`
        );
    }
    if (row.demandCharge !== 0) {
        parts.push(
            `demand ${symbol}${row.demandCharge.toFixed(fractionDigits)} ` +
                `by ${tenantDemandMethodLabel(demandMethod)}`
        );
    }
    for (const tax of row.taxes) {
        const qualifier = tax.exempt
            ? ' exempt'
            : tax.calculation === 'inclusive'
              ? ' included'
              : '';
        parts.push(
            `${tax.name}${qualifier} ${symbol}${tax.amount.toFixed(
                fractionDigits
            )}`
        );
    }
    return parts.join('; ');
}

function tenantDemandMethodLabel(method: TenantDemandAllocationMethod): string {
    if (method === 'coincident_master_peak') {
        return 'coincident master-peak contribution';
    }
    if (method === 'mixed_coincident_and_kwh_proxy') {
        return 'mixed coincident contribution/imported-kWh proxy';
    }
    return 'imported-kWh proxy (coincident samples unavailable)';
}

export function costCenterFor(
    shellyId: string,
    costCenters: ReadonlyMap<string, string[]>
): string | null {
    for (const [center, ids] of costCenters) {
        if (ids.includes(shellyId)) return center;
    }
    return null;
}
