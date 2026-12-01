import RpcError from '@platform/rpc/types/RpcError';

import type {
    EnergyDeleteMeterConnectionParams,
    EnergyDeleteMeterConnectionResponse,
    EnergyListMeterConnectionsParams,
    EnergyListMeterConnectionsResponse,
    EnergyMeterConnection,
    EnergySaveMeterConnectionParams
} from '@contracts/energy';
import type {
    MeterConnectionHandlerDeps,
    MeterConnectionRepoSeam,
    MeterConnectionSender
} from '../types/energyMeterConnectionHandlers.types';
import type {SaveMeterConnectionDbParams} from '../types/energyMeterConnectionRepository.types';

export async function handleListMeterConnections(
    _params: EnergyListMeterConnectionsParams,
    deps: MeterConnectionHandlerDeps
): Promise<EnergyListMeterConnectionsResponse> {
    const org = requireOrg(deps.sender);
    const connections = await deps.repo.list(org);
    return {connections};
}

export async function handleDeleteMeterConnection(
    params: EnergyDeleteMeterConnectionParams,
    deps: MeterConnectionHandlerDeps
): Promise<EnergyDeleteMeterConnectionResponse> {
    const org = requireOrg(deps.sender);
    const deleted = await deps.repo.remove(params.id, org);
    return {deleted};
}

export function requireOrg(sender: MeterConnectionSender): string {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    return org;
}

export function toDbParams(
    params: EnergySaveMeterConnectionParams,
    org: string
): SaveMeterConnectionDbParams {
    return {
        id: params.id ?? null,
        org,
        meterId: params.meterId,
        fromNode: params.fromNode,
        toNode: params.toNode,
        positiveDirection: params.positiveDirection ?? 'from_to'
    };
}

export async function findSavedConnection(
    repo: MeterConnectionRepoSeam,
    org: string,
    id: number
): Promise<EnergyMeterConnection> {
    const connections = await repo.list(org);
    const connection = connections.find((c) => c.id === id);
    if (!connection) {
        throw RpcError.Server(
            `saved meter connection ${id} could not be reloaded`
        );
    }
    return connection;
}
