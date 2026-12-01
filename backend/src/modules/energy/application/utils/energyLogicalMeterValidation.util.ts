import {
    type EnergyLogicalMeterPoint,
    type EnergySaveLogicalMeterParams,
    rolesForUtility
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import {currentTypeForLegacySource} from './energy/energyAxes.utils';
import {meterPointKey} from './energy/meterOwnership.utils';

import type {MeterReferenceChecks} from '../types/energyLogicalMeterValidation.types';

// Phase and componentKey dropped: channel energy is phase-summed, queries cannot split it
export function pointKey(p: EnergyLogicalMeterPoint): string {
    return meterPointKey(p.deviceId, p.channel ?? 0, p.tag);
}

export function assertEnergySourceMatchesUtility(
    params: EnergySaveLogicalMeterParams
): void {
    if (params.energySource == null || params.utilityType === 'electric')
        return;
    throw DomainError.invalidParams(
        `energySource is only valid for an electric logical meter; ` +
            `'${params.utilityType}' describes the flowing commodity itself`
    );
}

export async function assertMeterReferences(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    await assertPointsAccessible(params, checks);
    assertPointsUnowned(params, checks);
    assertParentInOrg(params, checks);
    assertFormulaMetersInOrg(params, checks);
    await assertKindInOrg(params, checks);
    await assertEnergySourceInOrg(params, checks);
    await assertGroupInOrg(params, checks);
    await assertLocationInOrg(params, checks);
}

export function assertCurrentTypeMatchesLegacyDomain(
    params: EnergySaveLogicalMeterParams
): void {
    for (const point of params.points ?? []) {
        if (point.currentType == null) continue;
        const derived = currentTypeForLegacySource(point.electricalDomain);
        if (derived === point.currentType) continue;
        const label = point.componentKey ?? `channel ${point.channel ?? 0}`;
        if (derived === null) {
            throw DomainError.invalidParams(
                `${label} on device ${point.deviceId} cannot declare ` +
                    `currentType '${point.currentType}' for legacy ` +
                    `electricalDomain '${point.electricalDomain}'`
            );
        }
        throw DomainError.invalidParams(
            `${label} on device ${point.deviceId} declares currentType ` +
                `'${point.currentType}' but legacy electricalDomain ` +
                `'${point.electricalDomain}' means '${derived}'`
        );
    }
}

// A point belongs to one meter; reassigning it is a clean error, not raw 23505.
function assertPointsUnowned(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): void {
    for (const point of params.points ?? []) {
        const owner = checks.pointOwner(point);
        if (owner !== null && owner !== params.id) {
            const label = point.componentKey ?? `channel ${point.channel ?? 0}`;
            throw DomainError.invalidParams(
                `${label} on device ${point.deviceId} already ` +
                    `belongs to meter ${owner}; remove it there first`
            );
        }
    }
}

// Volume cannot tell water from gas, so both resolve to water; treat them as one
export function isVolumeCommodityPair(a: string, b: string): boolean {
    return (a === 'water' || a === 'gas') && (b === 'water' || b === 'gas');
}

export function assertRoleMatchesUtility(
    params: EnergySaveLogicalMeterParams
): void {
    const valid = rolesForUtility(params.utilityType);
    if (!valid.includes(params.role)) {
        throw DomainError.invalidParams(
            `role '${params.role}' is not valid for utilityType '${params.utilityType}'`
        );
    }
}

export function assertFormulaPointsExclusive(
    params: EnergySaveLogicalMeterParams
): void {
    const isFormula = params.aggregationMode === 'formula';
    const hasPoints = (params.points?.length ?? 0) > 0;
    if (isFormula) {
        if (!params.virtualFormula) {
            throw DomainError.invalidParams(
                'aggregationMode=formula requires a virtualFormula'
            );
        }
        if (hasPoints) {
            throw DomainError.invalidParams(
                'a virtual (formula) meter cannot also carry points'
            );
        }
        return;
    }
    if (params.virtualFormula) {
        throw DomainError.invalidParams(
            'virtualFormula is only allowed when aggregationMode=formula'
        );
    }
    if (!hasPoints) {
        throw DomainError.invalidParams(
            'a physical meter needs at least one point'
        );
    }
}

export function assertNotOwnParent(params: EnergySaveLogicalMeterParams): void {
    if (
        params.id !== undefined &&
        params.parentMeterId !== undefined &&
        params.parentMeterId !== null &&
        params.parentMeterId === params.id
    ) {
        throw DomainError.invalidParams('a meter cannot be its own parent');
    }
}

// Walks the parent chain to catch cycles (A to B to A); seen also stops on existing cycles
export function assertNoParentCycle(
    meterId: number | undefined,
    parentMeterId: number | null | undefined,
    parentOf: (id: number) => number | null
): void {
    if (meterId === undefined || parentMeterId == null) return;
    const seen = new Set<number>([meterId]);
    let cursor: number | null = parentMeterId;
    while (cursor != null) {
        if (seen.has(cursor)) {
            throw DomainError.invalidParams(
                `parentMeterId ${parentMeterId} would create a meter cycle`
            );
        }
        seen.add(cursor);
        cursor = parentOf(cursor);
    }
}

async function assertPointsAccessible(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    for (const point of params.points ?? []) {
        if (!(await checks.canAccessDevice(point.deviceId))) {
            throw new DomainError('PermissionDenied');
        }
    }
}

function assertParentInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): void {
    if (params.parentMeterId == null) return;
    if (!checks.isOrgMeter(params.parentMeterId)) {
        throw DomainError.invalidParams(
            `parentMeterId ${params.parentMeterId} is not a meter in your organization`
        );
    }
}

function assertFormulaMetersInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): void {
    if (!params.virtualFormula) return;
    for (const term of params.virtualFormula.terms) {
        if (!checks.isOrgMeter(term.meterId)) {
            throw DomainError.invalidParams(
                `virtualFormula references meter ${term.meterId} not in your organization`
            );
        }
    }
}

async function assertKindInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    if (params.kindId == null) return;
    if (!(await checks.isOrgKind(params.kindId))) {
        throw DomainError.invalidParams(
            `kindId '${params.kindId}' is not available to your organization`
        );
    }
}

async function assertEnergySourceInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    if (params.energySource == null) return;
    if (!(await checks.isOrgEnergySource(params.energySource))) {
        throw DomainError.invalidParams(
            `energySource '${params.energySource}' is not available to your organization`
        );
    }
}

async function assertGroupInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    if (params.groupId == null) return;
    if (!(await checks.isOrgGroup(params.groupId))) {
        throw DomainError.invalidParams(
            `groupId ${params.groupId} is not a group in your organization`
        );
    }
}

async function assertLocationInOrg(
    params: EnergySaveLogicalMeterParams,
    checks: MeterReferenceChecks
): Promise<void> {
    if (params.locationId == null) return;
    if (!(await checks.isOrgLocation(params.locationId))) {
        throw DomainError.invalidParams(
            `locationId ${params.locationId} is not a location in your organization`
        );
    }
}
