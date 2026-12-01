import {Injectable} from '@nestjs/common';

import {tuning} from '../../platform/config/tuning';
import {ObservabilityRecorder} from '../../platform/observability/services/observabilityRecorder.service';
import {initSharedRedis} from '../../platform/redis/RedisClients';
import {installRedisServices} from '../../platform/redis/services/redisServices.service';

/** The Redis singletons as a Nest provider; app's shutdown path closes them. */
@Injectable()
export class RedisInfra {
    public constructor(private readonly recorder: ObservabilityRecorder) {}

    // Null adapters are the default; consumers depend on the port and never check a flag.
    public connect(): void {
        if (tuning.redis.disabled) return;
        initSharedRedis({url: tuning.redis.url});
        installRedisServices(this.recorder);
    }
}
