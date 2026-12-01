import {Injectable} from '@nestjs/common';

import {readyAuthzInvalidation} from '../ports/authzInvalidation.slot';

type TenantCacheInvalidator = (tenantId: string) => Promise<void>;

// Live sessions follow authz changes. The session layer connects these when it
// loads, so authz never imports the WebSocket code that imports authz.
export interface AuthzSessionHooks {
    invalidateTenant(tenantId: string): void;
    rebuildAllShapes(): number;
    refreshUser(userId: string): number;
    disconnectUser(userId: string, reason: string): number;
}

/** What AuthzInvalidation offers its takers. */
export interface AuthzInvalidationContract
    extends Pick<
        AuthzInvalidation,
        | 'registerAuthzTenantCacheInvalidator'
        | 'invalidateAuthzTenantCache'
        | 'connectAuthzSessionHooks'
        | 'invalidateTenantSessions'
        | 'rebuildAllSessionShapes'
        | 'refreshUserSessions'
        | 'disconnectUserSessions'
    > {}

@Injectable()
export class AuthzInvalidation implements AuthzInvalidationContract {
    private tenantCacheInvalidator: TenantCacheInvalidator | null = null;

    private sessionHooks: AuthzSessionHooks | null = null;

    registerAuthzTenantCacheInvalidator(
        invalidator: TenantCacheInvalidator
    ): void {
        this.tenantCacheInvalidator = invalidator;
    }

    async invalidateAuthzTenantCache(tenantId: string): Promise<void> {
        await this.tenantCacheInvalidator?.(tenantId);
    }

    connectAuthzSessionHooks(hooks: AuthzSessionHooks): void {
        this.sessionHooks = hooks;
    }

    invalidateTenantSessions(tenantId: string): void {
        this.sessionHooks?.invalidateTenant(tenantId);
    }

    rebuildAllSessionShapes(): number {
        return this.sessionHooks?.rebuildAllShapes() ?? 0;
    }

    /** Makes a user's live sessions re-resolve on the next request; returns how many matched. */
    refreshUserSessions(userId: string): number {
        return this.sessionHooks?.refreshUser(userId) ?? 0;
    }

    /** Closes a user's live sessions after telling the browser; returns how many matched. */
    disconnectUserSessions(userId: string, reason: string): number {
        return this.sessionHooks?.disconnectUser(userId, reason) ?? 0;
    }
}

export function registerAuthzTenantCacheInvalidator(
    invalidator: TenantCacheInvalidator
): void {
    readyAuthzInvalidation().registerAuthzTenantCacheInvalidator(invalidator);
}

export async function invalidateAuthzTenantCache(
    tenantId: string
): Promise<void> {
    await readyAuthzInvalidation().invalidateAuthzTenantCache(tenantId);
}

export function connectAuthzSessionHooks(hooks: AuthzSessionHooks): void {
    readyAuthzInvalidation().connectAuthzSessionHooks(hooks);
}

export function invalidateTenantSessions(tenantId: string): void {
    readyAuthzInvalidation().invalidateTenantSessions(tenantId);
}

export function rebuildAllSessionShapes(): number {
    return readyAuthzInvalidation().rebuildAllSessionShapes();
}

/** Makes a user's live sessions re-resolve on the next request; returns how many matched. */
export function refreshUserSessions(userId: string): number {
    return readyAuthzInvalidation().refreshUserSessions(userId);
}

/** Closes a user's live sessions after telling the browser; returns how many matched. */
export function disconnectUserSessions(userId: string, reason: string): number {
    return readyAuthzInvalidation().disconnectUserSessions(userId, reason);
}
