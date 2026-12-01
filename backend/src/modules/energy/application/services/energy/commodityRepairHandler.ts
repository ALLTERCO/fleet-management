import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    requireOrganization,
    validateRepairRequest
} from '../../utils/energyCommodityRepairHandler.util';
import {lookupShellyId} from './deviceAccessFilter';

import type {
    EnergyApplyCommodityRepairParams,
    EnergyApplyCommodityRepairResponse,
    EnergyPreviewCommodityRepairParams,
    EnergyPreviewCommodityRepairResponse
} from '@contracts/energy';
import type {Caller} from '@platform/rpc/Caller';
import type {CommodityRepairRepositoryContract} from '../../../adapters/repositories/commodityRepairRepository';

export async function handlePreviewCommodityRepair(
    params: EnergyPreviewCommodityRepairParams,
    sender: Caller,
    repo: CommodityRepairRepositoryContract
): Promise<EnergyPreviewCommodityRepairResponse> {
    const orgId = requireOrganization(sender);
    await requireDeviceAccess(params.deviceId, sender);
    validateRepairRequest(params);
    return repo.preview(orgId, params, sender.getUserId() ?? null);
}

export async function handleApplyCommodityRepair(
    params: EnergyApplyCommodityRepairParams,
    sender: Caller,
    repo: CommodityRepairRepositoryContract
): Promise<EnergyApplyCommodityRepairResponse> {
    const orgId = requireOrganization(sender);
    await requireDeviceAccess(params.deviceId, sender);
    // DB checks previewId is the same org and device under lock, so it cannot be swapped
    return repo.apply(
        orgId,
        params.previewId,
        params.deviceId,
        sender.getUserId() ?? null
    );
}

// A repair rewrites the device's history: update rights on it, not read.
async function requireDeviceAccess(
    deviceId: number,
    sender: Caller
): Promise<void> {
    const shellyId = lookupShellyId(deviceId);
    if (shellyId)
        return identityAccess.assertDeviceUpdateAccess(sender, [shellyId]);
    if (!identityAccess.canCrossOrganizationBoundary(sender)) {
        throw new DomainError('PermissionDenied');
    }
}
