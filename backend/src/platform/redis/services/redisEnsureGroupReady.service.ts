// Group creation for drain loops. It retries, so a Redis fault while a
// drainer starts cannot end the loop before its first read.

import {consumerSetup} from './ports/consumerSetup.slot';

import type {ConsumerReadiness} from './redisConsumerSetup.service';

export type GroupReadiness = ConsumerReadiness;

/** Consumers still waiting for their group. */
export function streamGroupsWaiting(): string[] {
    return consumerSetup().waiting();
}

export function ensureGroupReady(readiness: GroupReadiness): Promise<void> {
    return consumerSetup().ensureReady(readiness);
}
