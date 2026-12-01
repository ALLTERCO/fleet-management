// Authz module — shared types.
// Library-agnostic. ioredis types confined to redis-cache.ts.

import type {EffectiveShape} from '../../../../../platform/rpc/types';

export interface CachedEffectiveShape {
    version: number;
    shape: EffectiveShape;
    cachedAt: number;
    // Stable hash of builtInRoles the shape was built under. Mismatch
    // means a Zitadel grant changed without an FM authz mutation; treat
    // as miss so the resolver rebuilds rather than serving stale shape.
    rolesHash: string;
}

export interface RequestContext {
    mfaPresent?: boolean;
    sourceIp?: string;
    now?: number;
}

// Stable cache-key fragment for a request context. Sorted keys = order-independent.
export function requestContextCacheKey(ctx?: RequestContext): string {
    if (!ctx) return '';
    return (Object.keys(ctx) as Array<keyof RequestContext>)
        .sort()
        .filter((k) => ctx[k] !== undefined)
        .map((k) => `${k}=${String(ctx[k])}`)
        .join('&');
}

export type InvalidationHandler = (tenantId: string, version: number) => void;
