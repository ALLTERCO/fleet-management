import {Injectable} from '@nestjs/common';

import {DEV_MODE} from '../../../../../platform/config';
import {
    PUBLIC_JWT_SECRET_FALLBACK,
    getJwtToken as readJwtToken
} from '../../../../../platform/config/jwtSecret';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {getNodeRedServiceUser, NODE_RED_USER} from '../../utils/authn';
import {
    clearUserinfoCache,
    evictCachedUser,
    invalidateUserinfoCache,
    userinfoCacheStore
} from './cache';
import UserComponent from './UserComponent';

export {
    effectiveOrganizationIdForAuthenticatedUser,
    hasPlatformAdminAuthority,
    hasTrustedPlatformAdmin,
    isAllowedForPinnedOrganization,
    resolveAuthenticatedOrganizationId,
    type TrustedOrganizationFallback
} from '../../utils/authz/coarse';
export {UNAUTHORIZED_USER} from './identityAccessUnauthorizedUser.service';
// The main authentication function lives in tokenUser.ts.
export {getUserFromToken} from './tokenUser';

export {
    clearUserinfoCache,
    evictCachedUser,
    getNodeRedServiceUser,
    invalidateUserinfoCache,
    NODE_RED_USER
};

// Signing secret for FM-issued JWTs (Alexa, dev-mode, scoped PATs).
// Source: JWT_SECRET env var, then the dev fallback. Persistent component
// config is ignored so stale user.json cannot override deploy env.
export function getJwtToken(): string {
    return readJwtToken();
}

/** What User offers its takers. */
export interface UserContract
    extends Pick<
        User,
        'getUserComponent' | 'checkJwtSecret' | 'assertJwtSecretConfigured'
    > {}

@Injectable()
export class User implements UserContract {
    private readonly logger = getLogger('user');

    // ============================================================================
    // USER COMPONENT & CONSTANTS
    // ============================================================================

    public constructor(
        private readonly userComponent: UserComponent,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    // Registered on first use; `the app boot:registerDefaultComponents()` triggers
    // it. Module load itself is side-effect-free.
    private moduleRegistered = false;

    getUserComponent(): UserComponent {
        if (!this.moduleRegistered) {
            this.moduleRegistered = true;
            this.observabilityRecorder.registerModule('auth', {
                stats: () => ({
                    userinfoCacheSize: userinfoCacheStore().size
                }),
                topology: {
                    role: 'service',
                    cluster: 'security',
                    downstreams: ['wsCommands', 'commander'],
                    label: 'Auth',
                    description: 'User authentication + userinfo cache',
                    route: '/monitoring/services'
                }
            });
        }
        return this.userComponent;
    }

    // Refuse to start if the JWT secret is missing or matches the public fallback.
    // DEV_MODE keeps booting (with a critical warn) so local dev isn't blocked.
    // Pure helper exported so tests don't need to stub the user module.
    checkJwtSecret(
        secret: string,
        devMode: boolean,
        log: {error: typeof console.error; warn: typeof console.warn} = this
            .logger
    ): void {
        if (!secret || secret === PUBLIC_JWT_SECRET_FALLBACK) {
            const msg = `JWT secret is missing or equals the public fallback '${PUBLIC_JWT_SECRET_FALLBACK}'. Set JWT_SECRET (≥ 32 random bytes) in deploy/env/<env>.env and redeploy. All FM-signed tokens (Alexa, dev-mode, scoped PATs) are forgeable until this is fixed.`;
            if (devMode) {
                log.error(
                    'CRITICAL: %s — continuing because DEV_MODE=true',
                    msg
                );
                return;
            }
            throw new Error(msg);
        }
        if (secret.length < 32) {
            log.warn(
                'JWT secret is shorter than 32 bytes (length=%d) — recommend rotating to a longer random value',
                secret.length
            );
        }
    }

    // Boot-time wrapper. Reads the live secret + DEV_MODE singleton.
    assertJwtSecretConfigured(): void {
        this.checkJwtSecret(getJwtToken(), DEV_MODE);
    }
}
