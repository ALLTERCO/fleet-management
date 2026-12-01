import {rateLimiter} from '@platform/redis/services/redisServices.service';
import {DomainError} from '@platform/shared/errors/domainError';

import {bucketKey} from '../../utils/deviceConnectionRateLimits.util';

import type {DeviceIngressRateLimitInput} from '../../types/deviceConnectionRateLimits.types';

export async function enforceDeviceIngressRateLimit(
    input: DeviceIngressRateLimitInput
): Promise<void> {
    const allowed = await rateLimiter.consume(
        bucketKey(input),
        input.capacityPerMinute,
        input.capacityPerMinute / 60
    );
    if (allowed) return;
    throw new DomainError('RateLimitExceeded', {
        details: {method: `deviceIngress.${input.scope}`}
    });
}
