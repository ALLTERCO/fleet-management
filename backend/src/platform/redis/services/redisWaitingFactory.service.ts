import {Injectable} from '@nestjs/common';

import {RedisWaiting} from './redisWaiting.service';

/** What RedisWaitingFactory offers its takers. */
export interface RedisWaitingFactoryContract
    extends Pick<RedisWaitingFactory, 'build'> {}

/** Builds the Redis waiting list; the slot calls it because callers run before Nest boots. */
@Injectable()
export class RedisWaitingFactory implements RedisWaitingFactoryContract {
    static create(): RedisWaiting {
        return new RedisWaitingFactory().build();
    }

    build(): RedisWaiting {
        return new RedisWaiting();
    }
}
