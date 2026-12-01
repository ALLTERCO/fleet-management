import {tuning} from '../config';
import {getSharedRedis} from './RedisClients';
import {RedisStream, type RedisStreamOptions} from './RedisStream';

export const organizationDeletionFenceKey = () =>
    `${tuning.redis.keyPrefix}:organization:deletion:fences`;

function organizationFenceKey(lane: CommandStreamLane): string | undefined {
    return [
        'snapshot',
        'status',
        'sensor-capture',
        'em-sync',
        'device-event'
    ].includes(lane)
        ? organizationDeletionFenceKey()
        : undefined;
}

type LaneStreamOptions = Pick<RedisStreamOptions, 'byteLedger'>;

export type BlockingStreamLane =
    | 'audit'
    | 'device-event'
    | 'em-sync'
    | 'ingress-audit'
    | 'sensor-capture'
    | 'snapshot'
    | 'status';

export type CommandStreamLane =
    | 'audit'
    | 'device-event'
    | 'em-sync'
    | 'ingress-audit'
    | 'sensor-capture'
    | 'snapshot'
    | 'status';

// Each stream lane's own write maximum: half the setting on its client.
export function commandStreamLaneMaximum(
    lane: CommandStreamLane,
    total: number = tuning.redis.writeMaxPendingCommands
): number {
    if (total <= 0) return total;
    return isDurableLane(lane) ? Math.ceil(total / 2) : Math.floor(total / 2);
}

function isDurableLane(
    lane: CommandStreamLane
): lane is
    | 'audit'
    | 'device-event'
    | 'em-sync'
    | 'ingress-audit'
    | 'sensor-capture' {
    return (
        lane === 'audit' ||
        lane === 'device-event' ||
        lane === 'em-sync' ||
        lane === 'ingress-audit' ||
        lane === 'sensor-capture'
    );
}

export function commandStream(
    lane: CommandStreamLane,
    key: string,
    options: LaneStreamOptions = {}
): RedisStream {
    const clients = getSharedRedis();
    return new RedisStream(
        isDurableLane(lane) ? clients.durableWrite : clients.telemetryWrite,
        key,
        {
            ...options,
            organizationFenceKey: organizationFenceKey(lane),
            maxPendingWrites: commandStreamLaneMaximum(lane)
        }
    );
}

export function blockingStream(
    lane: BlockingStreamLane,
    key: string,
    options: LaneStreamOptions = {}
): RedisStream {
    return new RedisStream(blockingClient(lane), key, {
        ...options,
        organizationFenceKey: organizationFenceKey(lane)
    });
}

function blockingClient(lane: BlockingStreamLane) {
    const clients = getSharedRedis();
    switch (lane) {
        case 'audit':
            return clients.auditBlocking;
        case 'device-event':
            return clients.deviceEventBlocking;
        case 'em-sync':
            return clients.emSyncBlocking;
        case 'ingress-audit':
            return clients.ingressAuditBlocking;
        case 'sensor-capture':
            return clients.sensorCaptureBlocking;
        case 'snapshot':
            return clients.snapshotBlocking;
        case 'status':
            return clients.statusBlocking;
    }
}
