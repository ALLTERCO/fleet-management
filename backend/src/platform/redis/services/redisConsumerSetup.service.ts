import {Injectable} from '@nestjs/common';

import * as Observability from '../../observability/Observability';
import {getLogger} from '../../shared/services/logging/logger';
import {sleep} from '../../shared/services/sleep';
import {isRedisOomError} from '../RedisStream';
import {
    markRedisWaiting,
    redisFeaturesWaiting
} from './redisWaitingEntry.service';

const FEATURE_PREFIX = 'stream-group:';

/** What a drain loop hands over so its consumer group gets created. */
export interface ConsumerReadiness {
    source: string;
    retryMs: number;
    isStopped: () => boolean;
    ensure: () => Promise<void>;
}

/** What RedisConsumerSetup offers its takers. */
export interface RedisConsumerSetupContract
    extends Pick<RedisConsumerSetup, 'waiting' | 'ensureReady'> {}

/** Creates consumer groups for drain loops, retrying so a Redis fault cannot end a loop before its first read. */
@Injectable()
export class RedisConsumerSetup implements RedisConsumerSetupContract {
    private readonly logger = getLogger('redis-stream');

    /** Consumers still waiting for their group. */
    waiting(): string[] {
        return redisFeaturesWaiting()
            .filter((feature) => feature.startsWith(FEATURE_PREFIX))
            .map((feature) => feature.slice(FEATURE_PREFIX.length));
    }

    private markWaiting(source: string, isWaiting: boolean): void {
        markRedisWaiting(`${FEATURE_PREFIX}${source}`, isWaiting);
        Observability.setLabeledGauge(
            'redis_stream_group_waiting',
            {source},
            isWaiting ? 1 : 0
        );
    }

    private async tryEnsure(readiness: ConsumerReadiness): Promise<boolean> {
        try {
            await readiness.ensure();
            return true;
        } catch (err) {
            const oom = isRedisOomError(err);
            Observability.incrementLabeledCounter(
                'redis_stream_group_setup_errors_total',
                {source: readiness.source, reason: oom ? 'oom' : 'error'}
            );
            if (oom) {
                this.logger.error(
                    'group create failed source=%s: Redis is at maxmemory and refuses writes; this consumer does not read until the group exists, retrying in %dms',
                    readiness.source,
                    readiness.retryMs,
                    {err}
                );
            } else {
                this.logger.error(
                    'group create failed source=%s, retrying in %dms',
                    readiness.source,
                    readiness.retryMs,
                    {err}
                );
            }
            return false;
        }
    }

    async ensureReady(readiness: ConsumerReadiness): Promise<void> {
        try {
            while (!readiness.isStopped()) {
                if (await this.tryEnsure(readiness)) return;
                this.markWaiting(readiness.source, true);
                await sleep(readiness.retryMs);
            }
        } finally {
            if (this.waiting().includes(readiness.source)) {
                this.markWaiting(readiness.source, false);
            }
        }
    }
}
