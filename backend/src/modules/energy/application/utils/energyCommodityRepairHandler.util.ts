import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import type {
    ElectricalSource,
    EnergyCommodity,
    EnergyPreviewCommodityRepairParams
} from '@contracts/energy';
import type {Caller} from '@platform/rpc/Caller';

const MAX_REPAIR_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

export function requireOrganization(sender: Caller): string {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    return orgId;
}

export function validateRepairRequest(
    params: EnergyPreviewCommodityRepairParams
): void {
    const from = new Date(params.from);
    const to = new Date(params.to);
    if (
        !Number.isFinite(from.getTime()) ||
        !Number.isFinite(to.getTime()) ||
        to <= from
    ) {
        throw invalid('to must be later than from');
    }
    if (to.getTime() - from.getTime() > MAX_REPAIR_RANGE_MS) {
        throw invalid('commodity repair range cannot exceed 366 days');
    }
    if (to.getTime() > Date.now()) {
        throw invalid('commodity repair must end in recorded history');
    }
    assertAxes(
        params.tag,
        params.expectedCommodity,
        params.expectedElectricalSource,
        'expected'
    );
    assertAxes(
        params.tag,
        params.targetCommodity,
        params.targetElectricalSource,
        'target'
    );
    if (
        params.expectedCommodity === params.targetCommodity &&
        params.expectedElectricalSource === params.targetElectricalSource
    ) {
        throw invalid('target identity must differ from expected identity');
    }
}

function assertAxes(
    tag: EnergyPreviewCommodityRepairParams['tag'],
    commodity: EnergyCommodity,
    electricalSource: ElectricalSource | null,
    label: string
): void {
    const allowed = allowedCommodities(tag);
    if (!allowed.has(commodity)) {
        throw invalid(
            `${label} commodity '${commodity}' is invalid for '${tag}'`
        );
    }
    if (commodity === 'electricity' && electricalSource === null) {
        throw invalid(`${label} electrical source is required for electricity`);
    }
    if (commodity !== 'electricity' && electricalSource !== null) {
        throw invalid(
            `${label} electrical source must be null for ${commodity}`
        );
    }
}

function allowedCommodities(
    tag: EnergyPreviewCommodityRepairParams['tag']
): ReadonlySet<EnergyCommodity> {
    if (tag === 'volume_l' || tag === 'volume_m3') {
        return new Set(['water', 'gas']);
    }
    return new Set(['electricity']);
}

function invalid(message: string): DomainError {
    return new DomainError('ValidationFailed', {
        message,
        field: 'commodityRepair'
    });
}
