import {Injectable} from '@nestjs/common';

import {RedisConsentRecords} from './redisConsentRecords.service';

/** What RedisConsentRecordsFactory offers its takers. */
export interface RedisConsentRecordsFactoryContract
    extends Pick<RedisConsentRecordsFactory, 'build'> {}

/** Builds the consent record reader; the slot calls it because callers run before Nest boots. */
@Injectable()
export class RedisConsentRecordsFactory
    implements RedisConsentRecordsFactoryContract
{
    static create(): RedisConsentRecords {
        return new RedisConsentRecordsFactory().build();
    }

    build(): RedisConsentRecords {
        return new RedisConsentRecords();
    }
}
