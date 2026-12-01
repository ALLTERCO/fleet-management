import {Injectable} from '@nestjs/common';

import {RedisConsumerSetup} from './redisConsumerSetup.service';

/** What RedisConsumerSetupFactory offers its takers. */
export interface RedisConsumerSetupFactoryContract
    extends Pick<RedisConsumerSetupFactory, 'build'> {}

/** Builds the consumer setup; the slot calls it because callers run before Nest boots. */
@Injectable()
export class RedisConsumerSetupFactory
    implements RedisConsumerSetupFactoryContract
{
    static create(): RedisConsumerSetup {
        return new RedisConsumerSetupFactory().build();
    }

    build(): RedisConsumerSetup {
        return new RedisConsumerSetup();
    }
}
