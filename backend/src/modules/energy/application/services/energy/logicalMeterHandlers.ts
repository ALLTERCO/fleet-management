// deps bundles sender, repository and kind lookup; rules live in logicalMeterValidation

import {DomainError} from '@platform/shared/errors/domainError';

import {
    findSavedMeter,
    requireOrg,
    toDbParams
} from '../../utils/energyLogicalMeterHandlers.util';
import {
    assertMeterReferences,
    assertNoParentCycle,
    pointKey
} from '../../utils/energyLogicalMeterValidation.util';
import {senderCanAccessDevice} from './deviceAccessFilter';
import {assertMeterShape} from './logicalMeterValidation';

import type {
    EnergySaveLogicalMeterParams,
    EnergySaveLogicalMeterResponse
} from '@contracts/energy';
import type {LogicalMeterHandlerDeps} from '../../types/energyLogicalMeterHandlers.types';

export async function handleSaveLogicalMeter(
    params: EnergySaveLogicalMeterParams,
    deps: LogicalMeterHandlerDeps
): Promise<EnergySaveLogicalMeterResponse> {
    const org = requireOrg(deps.sender);
    assertMeterShape(params);

    // Checks use the caller's org meters and device access, so no payload reaches another org
    const orgMeters = await deps.repo.list(org);
    const orgMeterIds = new Set(orgMeters.map((m) => m.id));
    // Point -> owning meter, so a reassignment is caught before the insert.
    const pointOwners = new Map<string, number>();
    for (const m of orgMeters) {
        for (const p of m.points) pointOwners.set(pointKey(p), m.id);
    }
    await assertMeterReferences(params, {
        canAccessDevice: (deviceId) =>
            senderCanAccessDevice(deviceId, deps.sender),
        isOrgMeter: (meterId) => orgMeterIds.has(meterId),
        isOrgKind: (kindId) => deps.kindExists(org, kindId),
        isOrgEnergySource: (sourceId) => deps.energySourceExists(org, sourceId),
        isOrgGroup: (groupId) => deps.groupExists(org, groupId),
        isOrgLocation: (locationId) => deps.locationExists(org, locationId),
        pointOwner: (point) => pointOwners.get(pointKey(point)) ?? null
    });
    assertNoParentCycle(params.id, params.parentMeterId, (id) => {
        return orgMeters.find((m) => m.id === id)?.parentMeterId ?? null;
    });

    const existing = orgMeters.find((meter) => meter.id === params.id);
    if (
        existing &&
        (existing.role !== params.role ||
            (existing.kindId ?? null) !== (params.kindId ?? null))
    ) {
        throw DomainError.invalidParams(
            'Existing logical-meter role and end use must be changed through ' +
                'Energy.PreviewLogicalMeterMeaningChange and ' +
                'Energy.ApplyLogicalMeterMeaningChange'
        );
    }
    const id = await deps.repo.save(toDbParams(params, org, existing));
    const meter = await findSavedMeter(deps.repo, org, id);
    return {meter};
}
