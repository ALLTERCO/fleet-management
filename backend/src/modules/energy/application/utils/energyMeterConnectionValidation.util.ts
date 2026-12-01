import {
    type EnergyMeterConnection,
    type EnergySaveMeterConnectionParams
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import {deriveBalancePosition} from './energy/energyAxes.utils';

import type {ConnectionReferenceChecks} from '../types/energyMeterConnectionValidation.types';

export function assertConnectionReferences(
    params: EnergySaveMeterConnectionParams,
    checks: ConnectionReferenceChecks
): void {
    if (!checks.isOrgMeter(params.meterId)) {
        throw DomainError.invalidParams(
            `meterId ${params.meterId} is not a meter in your organization`
        );
    }
}

export function assertConnectionBalanceConsistent(
    params: EnergySaveMeterConnectionParams,
    existing: readonly EnergyMeterConnection[]
): void {
    const candidate: EnergyMeterConnection = {
        id: params.id ?? -1,
        meterId: params.meterId,
        fromNode: params.fromNode,
        toNode: params.toNode,
        positiveDirection: params.positiveDirection ?? 'from_to'
    };
    const meterEdges = existing.filter(
        (edge) => edge.meterId === params.meterId && edge.id !== params.id
    );
    try {
        deriveBalancePosition([...meterEdges, candidate]);
    } catch {
        throw DomainError.invalidParams(
            'one logical meter cannot span both input and output sides of a transformation'
        );
    }
}

export function assertMeterPresent(
    params: EnergySaveMeterConnectionParams
): void {
    if (params.meterId === undefined || params.meterId === null) {
        throw DomainError.invalidParams('meterId is required');
    }
}

export function assertDistinctNodes(
    params: EnergySaveMeterConnectionParams
): void {
    if (params.fromNode === params.toNode) {
        throw DomainError.invalidParams('fromNode and toNode must differ');
    }
}
