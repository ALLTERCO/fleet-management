// Writes the tier-1 operator override the classifier reads first, then refreshes the cache

import {DomainError} from '@platform/shared/errors/domainError';

import {commodityForTag} from '../energyClassifier';
import {senderCanAccessDevice} from './deviceAccessFilter';

import type {
    EnergyClassificationRow,
    EnergySetPointOverrideParams,
    EnergySetPointOverrideResponse
} from '@contracts/energy';
import type {PointOverrideHandlerDeps} from '../../types/energyPointOverrideHandlerEnergy.types';

/** Independent tag and domain allowed a water volume that was also AC mains (m3 as Wh) */
function assertTagAgreesWithDomain(
    tag: EnergyClassificationRow['tag'],
    domain: EnergyClassificationRow['domain']
): void {
    if (tag === 'volume_returned_m3' && domain !== 'gas') {
        throw DomainError.invalidParams(
            "tag 'volume_returned_m3' is an explicit gas injection counter and requires electricalDomain 'gas'"
        );
    }
    const implied = commodityForTag(tag);
    if (implied === null || implied === 'electricity') return;
    if (ELECTRICAL_DOMAINS.has(domain)) {
        throw DomainError.invalidParams(
            `tag '${tag}' measures ${implied}, so it cannot also be '${domain}'. ` +
                `Use 'unspecified'${implied === 'water' ? " or 'gas'" : ''} instead.`
        );
    }
}

const ELECTRICAL_DOMAINS: ReadonlySet<string> = new Set([
    'ac_mains',
    'dc_pv',
    'dc_battery',
    'dc_bus'
]);

export async function handleSetPointOverride(
    params: EnergySetPointOverrideParams,
    deps: PointOverrideHandlerDeps
): Promise<EnergySetPointOverrideResponse> {
    if (!(await senderCanAccessDevice(params.deviceId, deps.sender))) {
        throw new DomainError('PermissionDenied');
    }
    assertTagAgreesWithDomain(params.tag, params.electricalDomain);
    await deps.repo.upsertClassification({
        device: params.deviceId,
        componentKey: params.componentKey,
        tag: params.tag,
        domain: params.electricalDomain,
        channel: params.channel,
        who: deps.sender.getUserId?.() ?? null
    });
    deps.overrideCache.set(params.deviceId, params.componentKey, {
        tag: params.tag,
        domain: params.electricalDomain,
        channel: params.channel
    });
    await deps.repo.refreshDeviceOverrides(params.deviceId);
    return {ok: true};
}
