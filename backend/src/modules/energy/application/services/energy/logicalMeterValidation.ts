// Shape rules the DB also enforces, plus checks that referenced ids belong to the org

import {
    type EnergySaveLogicalMeterParams,
    meterTagsForUtility
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    assertCurrentTypeMatchesLegacyDomain,
    assertEnergySourceMatchesUtility,
    assertFormulaPointsExclusive,
    assertNotOwnParent,
    assertRoleMatchesUtility,
    isVolumeCommodityPair
} from '../../utils/energyLogicalMeterValidation.util';
import {meterMetric} from '../../utils/energyMeterGrouping.util';
import {commodityForTag, type EnergyTag} from '../energyClassifier';

export function assertMeterShape(params: EnergySaveLogicalMeterParams): void {
    assertRoleMatchesUtility(params);
    assertUtilityMatchesPoints(params);
    assertEnergySourceMatchesUtility(params);
    assertCurrentTypeMatchesLegacyDomain(params);
    assertFormulaPointsExclusive(params);
    assertNotOwnParent(params);
}

// Reject points the utility cannot supply, or the meter silently drops from groupings
function assertUtilityMatchesPoints(
    params: EnergySaveLogicalMeterParams
): void {
    const allowedTags = meterTagsForUtility(params.utilityType);
    const utility = utilityCommodity(params.utilityType);
    if (utility === null) return;
    const gasDirections = new Set<'import' | 'export'>();
    for (const point of params.points ?? []) {
        const label = point.componentKey ?? `channel ${point.channel ?? 0}`;
        if (!allowedTags.includes(point.tag)) {
            throw DomainError.invalidParams(
                `${label} on device ${point.deviceId} reports tag '${point.tag}', ` +
                    `which cannot back a '${params.utilityType}' logical meter`
            );
        }
        if (
            (point.tag === 'volume_m3' ||
                point.tag === 'volume_returned_m3' ||
                point.tag === 'volume_l') &&
            ((params.utilityType === 'gas' &&
                point.electricalDomain !== 'gas') ||
                (params.utilityType === 'water' &&
                    point.electricalDomain === 'gas'))
        ) {
            throw DomainError.invalidParams(
                `${label} on device ${point.deviceId} is classified as ` +
                    `'${point.electricalDomain ?? 'unclassified'}', not '${params.utilityType}'`
            );
        }
        if (params.utilityType === 'gas') {
            const expectedDirection =
                point.tag === 'volume_returned_m3' ? 'export' : 'import';
            gasDirections.add(expectedDirection);
            if (
                point.directionHint != null &&
                point.directionHint !== expectedDirection
            ) {
                throw DomainError.invalidParams(
                    `${label} on device ${point.deviceId} measures gas ${expectedDirection}, ` +
                        `but directionHint is '${point.directionHint}'`
                );
            }
            if (
                point.tag === 'volume_returned_m3' &&
                point.directionHint !== 'export'
            ) {
                throw DomainError.invalidParams(
                    `${label} on device ${point.deviceId} is returned gas and requires ` +
                        "directionHint 'export'"
                );
            }
        }
        const implied = commodityForTag(point.tag);
        if (implied === null || implied === utility) continue;
        // Volume cannot tell water from gas, so either reading is acceptable.
        if (isVolumeCommodityPair(implied, utility)) continue;
        throw DomainError.invalidParams(
            `${label} on device ${point.deviceId} measures ${implied}, ` +
                `which a '${params.utilityType}' meter cannot count`
        );
    }
    if (gasDirections.size > 1) {
        throw DomainError.invalidParams(
            'one gas logical meter cannot mix consumed volume_m3/volume_l with ' +
                'returned volume_returned_m3; save separate import and injection meters'
        );
    }
}

// Derived from meterMetric so there is no second utility-to-commodity table to drift
function utilityCommodity(utilityType: string): string | null {
    const [primaryTag] = meterMetric(utilityType).tags;
    return primaryTag ? commodityForTag(primaryTag as EnergyTag) : null;
}
