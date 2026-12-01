import {Injectable} from '@nestjs/common';

/** What RedisWaiting offers its takers. */
export interface RedisWaitingContract
    extends Pick<RedisWaiting, 'mark' | 'features'> {}

/** Redis-backed features that wait for Redis to accept a command they need, for example a consumer group or a subscription while Redis is at maxmemory. The process still serves; health reports these as degraded. */
@Injectable()
export class RedisWaiting implements RedisWaitingContract {
    private readonly waiting = new Set<string>();

    mark(feature: string, isWaiting: boolean): void {
        if (isWaiting) this.waiting.add(feature);
        else this.waiting.delete(feature);
    }

    features(): string[] {
        return [...this.waiting].sort();
    }
}
