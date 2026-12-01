import type {DeviceRuntimeOwnershipLease} from '../types/deviceConnectionFence.types';

export const OWNERSHIP_TTL_MS = 30_000;

export const OWNERSHIP_HEARTBEAT_MS = 10_000;

// Renew must succeed one heartbeat before the Redis key can expire, so no second owner overlaps.
export const OWNERSHIP_RENEW_DEADLINE_MS =
    OWNERSHIP_TTL_MS - OWNERSHIP_HEARTBEAT_MS;

export const IDENTITY_FENCE_TTL_MS = 5 * 60_000;

export function sameOwnershipLease(
    left: DeviceRuntimeOwnershipLease | undefined,
    right: DeviceRuntimeOwnershipLease
): boolean {
    return left?.ownerId === right.ownerId && left.leaseId === right.leaseId;
}

export function ackKey(operationId: string, instanceId: string): string {
    return `device-identity-change:${operationId}:ack:${instanceId}`;
}
