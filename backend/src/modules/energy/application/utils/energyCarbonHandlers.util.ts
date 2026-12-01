import {type EmissionFactorSpec} from '@contracts/carbon.js';
import RpcError from '@platform/rpc/types/RpcError.js';
import {
    isAllDayWindow,
    isOvernightWindow
} from '@platform/rpc/utils/timeWindow.js';
import {DomainError} from '@platform/shared/errors/domainError';

import {quantityMetric} from './report/tariffQuantity.utils';

import type {TariffBilledUnit} from '@contracts/tariff.js';
import type {CarbonSenderCapabilities} from '../types/energyCarbonHandlers.types';

export function requireOrg(sender: CarbonSenderCapabilities): string {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    return org;
}

export function assertPeriod(
    from: string,
    to: string | null | undefined
): void {
    const start = new Date(from).getTime();
    const end = to == null ? null : new Date(to).getTime();
    if (!Number.isFinite(start) || (end !== null && !Number.isFinite(end))) {
        throw DomainError.invalidParams(
            'effective period must use ISO timestamps'
        );
    }
    if (
        end !== null &&
        (isAllDayWindow(start, end) || isOvernightWindow(start, end))
    ) {
        throw DomainError.invalidParams(
            'effectiveTo must be after effectiveFrom'
        );
    }
}

export function assertText(value: string, field: string): void {
    if (value.trim().length === 0) {
        throw DomainError.invalidParams(`${field} must not be blank`);
    }
}

export function assertCanonicalCommodityUnit(
    commodity: EmissionFactorSpec['commodity'],
    billedUnit: string
): void {
    if (!quantityMetric(commodity, billedUnit as TariffBilledUnit)) {
        throw DomainError.invalidParams(
            `billedUnit '${billedUnit}' is not valid for commodity '${commodity}'`
        );
    }
}
