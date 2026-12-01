import {Injectable} from '@nestjs/common';

import {RedisWriteCapacity} from './redisWriteCapacity.service';

/** What RedisWriteCapacityFactory offers its takers. */
export interface RedisWriteCapacityFactoryContract
    extends Pick<RedisWriteCapacityFactory, 'build'> {}

/** Builds the Redis write bound; the slot calls it because callers run before Nest boots. */
@Injectable()
export class RedisWriteCapacityFactory
    implements RedisWriteCapacityFactoryContract
{
    static create(): RedisWriteCapacity {
        return new RedisWriteCapacityFactory().build();
    }

    build(): RedisWriteCapacity {
        return new RedisWriteCapacity();
    }
}
