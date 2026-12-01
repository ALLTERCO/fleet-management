import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';

/** What RedisAdapterLog offers its takers. */
export interface RedisAdapterLogContract
    extends Pick<RedisAdapterLog, 'logger'> {}

/** The logger the Redis adapters share. */
@Injectable()
export class RedisAdapterLog implements RedisAdapterLogContract {
    readonly logger = getLogger('redis-adapters');
}
