// Shape rules the DB also enforces, plus a check that the edge's meter is in the org

import {
    type EnergySaveMeterConnectionParams,
    METER_CONNECTION_DIRECTIONS,
    METER_CONNECTION_NODES
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    assertDistinctNodes,
    assertMeterPresent
} from '../../utils/energyMeterConnectionValidation.util';

const NODE_SET: ReadonlySet<string> = new Set(METER_CONNECTION_NODES);
const DIRECTION_SET: ReadonlySet<string> = new Set(METER_CONNECTION_DIRECTIONS);

export function assertConnectionShape(
    params: EnergySaveMeterConnectionParams
): void {
    assertMeterPresent(params);
    assertNode('fromNode', params.fromNode);
    assertNode('toNode', params.toNode);
    assertDistinctNodes(params);
    assertDirection(params);
}

function assertNode(field: string, value: string): void {
    if (!NODE_SET.has(value)) {
        throw DomainError.invalidParams(
            `${field} '${value}' is not a valid node`
        );
    }
}

function assertDirection(params: EnergySaveMeterConnectionParams): void {
    const dir = params.positiveDirection;
    if (dir !== undefined && !DIRECTION_SET.has(dir)) {
        throw DomainError.invalidParams(
            `positiveDirection '${dir}' is not valid`
        );
    }
}
