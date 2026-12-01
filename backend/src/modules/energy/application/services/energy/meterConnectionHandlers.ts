// deps bundles sender and repository; validation is shared in meterConnectionValidation

import {
    findSavedConnection,
    requireOrg,
    toDbParams
} from '../../utils/energyMeterConnectionHandlers.util';
import {
    assertConnectionBalanceConsistent,
    assertConnectionReferences
} from '../../utils/energyMeterConnectionValidation.util';
import {assertConnectionShape} from './meterConnectionValidation';

import type {
    EnergySaveMeterConnectionParams,
    EnergySaveMeterConnectionResponse
} from '@contracts/energy';
import type {MeterConnectionHandlerDeps} from '../../types/energyMeterConnectionHandlers.types';

export async function handleSaveMeterConnection(
    params: EnergySaveMeterConnectionParams,
    deps: MeterConnectionHandlerDeps
): Promise<EnergySaveMeterConnectionResponse> {
    const org = requireOrg(deps.sender);
    assertConnectionShape(params);

    const orgMeterIds = new Set(await deps.listOrgMeterIds(org));
    assertConnectionReferences(params, {
        isOrgMeter: (meterId) => orgMeterIds.has(meterId)
    });
    assertConnectionBalanceConsistent(params, await deps.repo.list(org));

    const id = await deps.repo.save(toDbParams(params, org));
    const connection = await findSavedConnection(deps.repo, org, id);
    return {connection};
}
