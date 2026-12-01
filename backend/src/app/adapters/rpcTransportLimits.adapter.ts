import {Injectable} from '@nestjs/common';

import {ScopedTokenAccess} from '../../modules/identity-access/application/services/auth/scopedTokenAccess';
import {registerRateLimitPool} from '../../platform/web/services/webRateLimit.service';

import type {
    RateLimitPool,
    RpcTransportLimits
} from '../../platform/rpc/types/rpcPorts';

/** rpc-core's transport-limits port over the rate limiter and scoped tokens. */
@Injectable()
export class RpcTransportLimitsAdapter implements RpcTransportLimits {
    constructor(private readonly scopedTokenAccess: ScopedTokenAccess) {}

    public declareRateLimitPool(method: string, pool: RateLimitPool): void {
        registerRateLimitPool(method, pool);
    }

    public declareScopedTokenPurpose(method: string, purpose: string): void {
        this.scopedTokenAccess.register(method, purpose);
    }
}
