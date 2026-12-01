import {type BillSetParams} from '@contracts/bill';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {isRealCalendarDate} from './energyBillActualsRepository.util';

import type {Caller} from '@platform/rpc/Caller';

export function requireOrg(sender: Caller): string {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    return orgId;
}

// A bill is not a report: no scope selector names it.
export const NOT_A_REPORT_ID = (): undefined => undefined;

export function validatePeriod(params: BillSetParams): void {
    if (
        !isRealCalendarDate(params.periodStart) ||
        !isRealCalendarDate(params.periodEnd)
    ) {
        throw DomainError.invalidParams(
            'periodStart and periodEnd must be real calendar dates'
        );
    }
    if (params.periodEnd < params.periodStart) {
        throw DomainError.invalidParams(
            'periodEnd must be on or after periodStart'
        );
    }
}
