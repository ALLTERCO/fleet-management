import {Injectable} from '@nestjs/common';

import {RedisAdapterLog} from './redisAdapterLog.service';

/** What RedisAdapterLogFactory offers its takers. */
export interface RedisAdapterLogFactoryContract
    extends Pick<RedisAdapterLogFactory, 'build'> {}

/** Builds the adapter log; the slot calls it because callers run before Nest boots. */
@Injectable()
export class RedisAdapterLogFactory implements RedisAdapterLogFactoryContract {
    static create(): RedisAdapterLog {
        return new RedisAdapterLogFactory().build();
    }

    build(): RedisAdapterLog {
        return new RedisAdapterLog();
    }
}
