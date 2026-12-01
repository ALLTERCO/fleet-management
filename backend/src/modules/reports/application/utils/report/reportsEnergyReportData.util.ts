// Pure helpers of the energy report data read (organization, currency and
// rate inputs): no I/O, no state, so each stays testable alone.

import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {ReportGenerateEnergyParams} from '../../../../../types/api/report';
import type {TariffSpec} from '../../../../../types/api/tariff';

// Cost numbers come from the tariff's prices, so the report must display the
// tariff's currency. A caller-pinned currency that differs would mislabel the
// money — we don't convert FX, so fail loud instead of relabeling silently.
export function tariffDisplayCurrency(
    resolved: string,
    pinned: string | undefined,
    tariff: TariffSpec | null
): string {
    if (!tariff) return resolved;
    if (pinned && pinned !== tariff.currency) {
        throw RpcError.InvalidParams(
            `Report currency '${pinned}' does not match the tariff currency ` +
                `'${tariff.currency}'. The report bills in the tariff's currency.`
        );
    }
    return tariff.currency;
}

export function requireEnergyReportOrganization(
    sender: Caller,
    params: ReportGenerateEnergyParams
): string {
    return requireOrganizationId(sender, {
        organizationId: (params as {organizationId?: string}).organizationId
    });
}

export function invertDeviceMap(
    deviceMap: Map<number, string>
): (shellyID: string) => number | undefined {
    const inverse = new Map<string, number>();
    for (const [id, shellyID] of deviceMap) inverse.set(shellyID, id);
    return (shellyID) => inverse.get(shellyID);
}

// Fractional hour-of-day so a 07:30 tariff boundary keeps its minutes instead
// of truncating to 07:00 and misbilling that half hour.
export function hourFractionOf(time: string): number {
    const [h, m] = time.split(':');
    return Number.parseInt(h, 10) + Number.parseInt(m ?? '0', 10) / 60;
}

export function totalPriorConsumption(
    prior: ReadonlyMap<number, number>
): number {
    return [...prior.values()].reduce((sum, value) => sum + value, 0);
}
