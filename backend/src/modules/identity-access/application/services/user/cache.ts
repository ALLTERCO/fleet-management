import {createHash} from 'node:crypto';

import {readyUserCaches} from '../ports/userCaches.slot';

import type {user_t} from '../../../../../platform/rpc/types';
import type {CachedUserinfo} from '../../types/user/identityAccessCachedUserinfo.types';

// Cache TTL: 5 minutes
export const USERINFO_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * SHA-256 hash for cache key — collision-safe across any token volume.
 */
export function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export function userinfoCacheStore(): Map<string, CachedUserinfo> {
    return readyUserCaches().userinfoCacheStore();
}

export function invalidateUserinfoCache(accessToken: string): void {
    readyUserCaches().invalidateUserinfoCache(accessToken);
}

export function clearUserinfoCache(): void {
    readyUserCaches().clearUserinfoCache();
}

export function currentEvictionGeneration(): number {
    return readyUserCaches().currentEvictionGeneration();
}

export function getCachedUser(token: string): user_t | null {
    return readyUserCaches().getCachedUser(token);
}

export function cacheUser(
    token: string,
    user: user_t,
    tokenExpEpochSec?: number,
    opts?: {maxTtlMs?: number; evictionGeneration?: number}
): boolean {
    return readyUserCaches().cacheUser(token, user, tokenExpEpochSec, opts);
}

export function getCachedTokenExpiryMs(token: string): number | undefined {
    return readyUserCaches().getCachedTokenExpiryMs(token);
}

export function evictCachedUser(token: string): void {
    readyUserCaches().evictCachedUser(token);
}

export function evictCachedUserByCredentialId(credentialId: string): number {
    return readyUserCaches().evictCachedUserByCredentialId(credentialId);
}

export function getCachedAccountState(userId: string): boolean | undefined {
    return readyUserCaches().getCachedAccountState(userId);
}

export function cacheAccountState(
    userId: string,
    state: {active: boolean; evictionGeneration: number}
): boolean {
    return readyUserCaches().cacheAccountState(userId, state);
}

export function evictCachedUserByUserId(userId: string): number {
    return readyUserCaches().evictCachedUserByUserId(userId);
}

export function getInflightIntrospection(
    token: string
): Promise<user_t | undefined> | undefined {
    return readyUserCaches().getInflightIntrospection(token);
}

export function registerInflightIntrospection(
    token: string,
    promise: Promise<user_t | undefined>
): void {
    readyUserCaches().registerInflightIntrospection(token, promise);
}

export function isTokenRejected(token: string): boolean {
    return readyUserCaches().isTokenRejected(token);
}

export function markTokenRejected(token: string): void {
    readyUserCaches().markTokenRejected(token);
}

export function unmarkTokenRejected(token: string): void {
    readyUserCaches().unmarkTokenRejected(token);
}

export function claimFirstLogin(token: string): boolean {
    return readyUserCaches().claimFirstLogin(token);
}

export function sweepUserCaches(): void {
    readyUserCaches().sweepUserCaches();
}
