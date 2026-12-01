import {randomUUID} from 'node:crypto';

import {tuning} from '../../../../../platform/config';
import {kv} from '../../../../../platform/redis/services/redisServices.service';
import {readSystemHealthPublicationSequence} from './systemHealthPublicationFence';

import type {KvStorePort} from '../../../../../platform/redis/ports';

export interface HealthCheckResult {
    publicationSequence?: number;
    check: string;
    firing: boolean;
    title: string;
    message: string;
    metric: string;
    value: number;
    action: string;
}

export interface HealthPublicationState {
    sequence: number;
    sent: Array<[string, boolean]>;
    pending: Array<[string, HealthCheckResult[]]>;
}

export interface HealthPublicationStore {
    read(): Promise<{revision: string | null; state: HealthPublicationState}>;
    write(
        revision: string | null,
        state: HealthPublicationState
    ): Promise<string>;
}

export function healthPublicationKey(): string {
    return `${tuning.redis.keyPrefix}:v1:system-health:publication`;
}

export function makeHealthPublicationStore(
    port: KvStorePort = kv,
    key = healthPublicationKey(),
    seedSequence: () => Promise<number> = readSystemHealthPublicationSequence
): HealthPublicationStore {
    return {
        async read() {
            const revision = await port.get(key);
            const state: HealthPublicationState =
                revision === null
                    ? {sequence: await seedSequence(), sent: [], pending: []}
                    : JSON.parse(revision);
            if (revision === null && state.sequence > 0)
                throw Error(
                    'System health publication state is missing; restore Redis retry state with its database cursors'
                );
            if (
                !Number.isSafeInteger(state.sequence) ||
                state.sequence < 0 ||
                !Array.isArray(state.sent) ||
                !Array.isArray(state.pending)
            )
                throw Error('Invalid system health publication state');
            return {
                revision,
                state: {
                    sequence: state.sequence,
                    sent: state.sent,
                    pending: state.pending
                }
            };
        },
        async write(revision, state) {
            const next = JSON.stringify({...state, revision: randomUUID()});
            const accepted =
                revision === null
                    ? await port.setIfAbsent(key, next)
                    : await port.compareAndSet(key, revision, next);
            if (!accepted)
                throw Error('System health publication ownership changed');
            return next;
        }
    };
}
