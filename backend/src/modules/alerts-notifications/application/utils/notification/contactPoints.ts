import {readObject, readString} from './rowReaders';

export function readContactPointIds(
    contactPoints: unknown[],
    expectedType: string
): number[] {
    return contactPoints.flatMap((contactPoint) => {
        const record = readObject(contactPoint);
        const type = readString(record.type ?? record.kind);
        if (type !== expectedType) return [];
        const id = readPositiveInteger(
            record.id ??
                record.destinationGroupId ??
                record.channelId ??
                record.scheduleId
        );
        return id == null ? [] : [id];
    });
}

export interface ContactPointTargets {
    destinationGroupIds: number[];
    channelIds: number[];
}

/** Who one escalation stage rings: listed ids and typed contact points. */
export function readEscalationStageTargets(
    stage: unknown
): ContactPointTargets {
    const record = readObject(stage);
    const contactPoints = Array.isArray(record.contactPoints)
        ? record.contactPoints
        : [];
    return {
        destinationGroupIds: unique([
            ...readPositiveIntegerArray(record.destinationGroupIds),
            ...readContactPointIds(contactPoints, 'destination_group')
        ]),
        channelIds: unique([
            ...readPositiveIntegerArray(record.channelIds),
            ...readContactPointIds(contactPoints, 'channel')
        ])
    };
}

/** Every channel and destination group a policy names, stages included. */
export function readPolicyTargets(policy: {
    contactPoints: unknown[];
    escalationStages: unknown[];
}): ContactPointTargets {
    const stages = policy.escalationStages.map(readEscalationStageTargets);
    return {
        destinationGroupIds: unique([
            ...readContactPointIds(policy.contactPoints, 'destination_group'),
            ...stages.flatMap((stage) => stage.destinationGroupIds)
        ]),
        channelIds: unique([
            ...readContactPointIds(policy.contactPoints, 'channel'),
            ...stages.flatMap((stage) => stage.channelIds)
        ])
    };
}

function unique(values: number[]): number[] {
    return [...new Set(values)];
}

export function readPositiveIntegerArray(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) => {
        const id = readPositiveInteger(entry);
        return id == null ? [] : [id];
    });
}

// The id columns are 32-bit; a larger number can name nothing and would make
// the database function raise.
const MAX_ID = 2_147_483_647;

/** The one reading of an id, for contact points and for selectors. */
export function readPositiveInteger(value: unknown): number | null {
    const id =
        typeof value === 'string' && /^[1-9][0-9]*$/.test(value)
            ? Number(value)
            : value;
    return typeof id === 'number' &&
        Number.isInteger(id) &&
        id > 0 &&
        id <= MAX_ID
        ? id
        : null;
}
