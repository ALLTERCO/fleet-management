import RpcError from '@platform/rpc/types/RpcError';

import {legacyEnergySource} from './energy/energyAxes.utils';

import type {
    EnergyDeleteLogicalMeterParams,
    EnergyDeleteLogicalMeterResponse,
    EnergyListLogicalMetersParams,
    EnergyListLogicalMetersResponse,
    EnergyLogicalMeter,
    EnergySaveLogicalMeterParams
} from '@contracts/energy';
import type {
    LogicalMeterHandlerDeps,
    LogicalMeterRepoSeam,
    LogicalMeterSender
} from '../types/energyLogicalMeterHandlers.types';
import type {SaveLogicalMeterDbParams} from '../types/energyLogicalMeterRepository.types';

export async function handleListLogicalMeters(
    params: EnergyListLogicalMetersParams,
    deps: LogicalMeterHandlerDeps
): Promise<EnergyListLogicalMetersResponse> {
    const org = requireOrg(deps.sender);
    const meters = await deps.repo.list(
        org,
        params.scope?.groupId,
        params.scope?.locationId
    );
    return {meters};
}

export async function handleDeleteLogicalMeter(
    params: EnergyDeleteLogicalMeterParams,
    deps: LogicalMeterHandlerDeps
): Promise<EnergyDeleteLogicalMeterResponse> {
    const org = requireOrg(deps.sender);
    const deleted = await deps.repo.remove(params.id, org);
    return {deleted};
}

export function requireOrg(sender: LogicalMeterSender): string {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    return org;
}

export function toDbParams(
    params: EnergySaveLogicalMeterParams,
    org: string,
    existing: EnergyLogicalMeter | undefined
): SaveLogicalMeterDbParams {
    return {
        id: params.id ?? null,
        org,
        name: params.name,
        utilityType: params.utilityType,
        role: params.role,
        kindId: params.kindId ?? null,
        energySource: resolvedEnergySource(params, existing),
        phaseMode: params.phaseMode ?? 'unknown',
        aggregationMode: params.aggregationMode,
        parentMeterId: params.parentMeterId ?? null,
        groupId: params.groupId ?? null,
        locationId: params.locationId ?? null,
        costCenter: params.costCenter ?? null,
        virtualFormula: params.virtualFormula ?? null,
        points: params.points ?? []
    };
}

function resolvedEnergySource(
    params: EnergySaveLogicalMeterParams,
    existing: EnergyLogicalMeter | undefined
): string | null {
    if (params.energySource !== undefined) return params.energySource;
    if (existing?.energySource !== undefined) return existing.energySource;
    for (const point of params.points ?? []) {
        const source = legacyEnergySource(point.electricalDomain);
        if (source !== null) return source;
    }
    return null;
}

export async function findSavedMeter(
    repo: LogicalMeterRepoSeam,
    org: string,
    id: number
): Promise<EnergyLogicalMeter> {
    const meters = await repo.list(org);
    const meter = meters.find((m) => m.id === id);
    if (!meter) {
        throw RpcError.Server(
            `saved logical meter ${id} could not be reloaded`
        );
    }
    return meter;
}
