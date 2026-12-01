import RpcError from '@platform/rpc/types/RpcError';

import {
    meaningIneligibilityReasons,
    requireAccessibleMeter,
    requireOrganization,
    validateEffectiveFrom,
    validateRole,
    validateSourceReference,
    validationError
} from '../../utils/energyLogicalMeterMeaningHandlers.util';

import type {
    EnergyPreviewLogicalMeterMeaningChangeParams,
    EnergyPreviewLogicalMeterMeaningChangeResponse
} from '@contracts/energy';
import type {LogicalMeterMeaningHandlerDeps} from '../../types/energyLogicalMeterMeaningHandlers.types';

export async function handlePreviewLogicalMeterMeaningChange(
    params: EnergyPreviewLogicalMeterMeaningChangeParams,
    deps: LogicalMeterMeaningHandlerDeps
): Promise<EnergyPreviewLogicalMeterMeaningChangeResponse> {
    const organizationId = requireOrganization(deps.sender);
    const meter = await requireAccessibleMeter(
        organizationId,
        params.meterId,
        'update',
        deps
    );
    validateEffectiveFrom(params.effectiveFrom, deps.now?.() ?? new Date());
    validateSourceReference(params.sourceReference);
    validateRole(meter, params);
    const kindAvailable =
        params.kindId == null ||
        (await deps.kindExists(organizationId, params.kindId));
    const current = await deps.repo.getAt(
        organizationId,
        params.meterId,
        params.effectiveFrom
    );
    if (!current) {
        throw validationError(
            'effectiveFrom does not fall inside this meter history',
            'effectiveFrom'
        );
    }
    const latest = (
        await deps.repo.listHistory(organizationId, params.meterId, 1)
    ).versions[0];
    if (!latest) {
        throw RpcError.Server('logical meter has no meaning history');
    }
    const ineligibilityReasons = meaningIneligibilityReasons({
        params,
        current,
        latestRevision: latest.revision,
        kindAvailable
    });
    const proposed = {
        meterId: params.meterId,
        revision: latest.revision + 1,
        effectiveFrom: params.effectiveFrom,
        effectiveTo: current.effectiveTo,
        role: params.role,
        kindId: params.kindId
    };
    const affected = await deps.repo.impact(
        organizationId,
        params.meterId,
        params.effectiveFrom,
        current.effectiveTo
    );
    return deps.repo.savePreview(
        organizationId,
        params,
        {
            current,
            proposed,
            affected: affected.impact,
            impactFingerprint: affected.fingerprint,
            eligible: ineligibilityReasons.length === 0,
            ineligibilityReasons
        },
        deps.sender.getUserId?.() ?? null
    );
}
