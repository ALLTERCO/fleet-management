import {Injectable} from '@nestjs/common';

import {
    configRc,
    DEV_MODE,
    isZitadelConfigured,
    runtimeMetadata,
    type ServiceAccountConfig,
    tuning
} from '../../../../../platform/config';
import {envCsv, envStr} from '../../../../../platform/config/envReader';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import * as store from '../../../../../platform/database/PostgresProvider';
import * as Observability from '../../../../../platform/observability/Observability';
import {organizationDeletionStreams} from '../../../../../platform/redis/services/redisServices.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';
import {withTimeout} from '../../../../../platform/shared/services/withTimeout';
import {
    NODE_RED_DEFAULT_PERMISSIONS,
    upgradeRetiredNodeRedDefault
} from '../../utils/authn/nodeRedServicePermissions';
import {
    GRAFANA_SERVICE_USERNAME,
    NODE_RED_SERVICE_USERNAME
} from '../../utils/authn/serviceUsernames';
import {FLEET_ROLES} from '../../utils/authz/coarse';
import {getDeploymentTopology, identityDirectory} from '../../utils/identity';
import {hasPlatformAdminAuthority} from '../authz/coarse/PlatformAdminResolver';
import * as AuditLogger from '../ports/auditSink.slot';
import {readyUserTokenAuthService} from '../ports/userTokenAuthService.slot';
import {
    cacheUser,
    claimFirstLogin,
    currentEvictionGeneration,
    getCachedUser,
    getInflightIntrospection,
    isTokenRejected,
    markTokenRejected,
    registerInflightIntrospection
} from '../user/cache';
import {DefaultSigner, ScopedTokenSigner} from '../user/signers';
import {findScopedPat, touchScopedPatLastUsed} from '../user/tokenStore';
import {hasAccountStanding} from './AccountStanding';
import {authenticateExternalOidcToken} from './ExternalTokenUserResolver';
import {
    countAuthFailure,
    type ScopedTokenRejection,
    type ServiceTokenProvider,
    TokenAuthenticator,
    tokensMatch
} from './TokenAuthenticator';

import type {user_t} from '../../../../../platform/rpc/types';

function nodeRedOrgId(): string | undefined {
    const value = envStr('FM_NODE_RED_ORG_ID', '').trim();
    return value.length > 0 ? value : undefined;
}

// Unset = the default set; set but empty = no permissions.
function nodeRedPermissions(): string[] {
    return upgradeRetiredNodeRedDefault(
        envCsv('FM_NODE_RED_PERMISSIONS', NODE_RED_DEFAULT_PERMISSIONS)
    );
}

function nodeRedServiceToken(): string {
    return (
        envStr('FM_NODE_RED_SERVICE_TOKEN', '').trim() ||
        configRc.serviceAccounts?.nodered?.token?.trim() ||
        ''
    );
}

function nodeRedServiceUserId(): string | undefined {
    const value =
        envStr('FM_NODE_RED_SERVICE_USER_ID', '').trim() ||
        configRc.serviceAccounts?.nodered?.userId?.trim() ||
        '';
    return value.length > 0 ? value : undefined;
}

function grafanaOrgId(): string | undefined {
    const value = envStr('FM_GRAFANA_ORG_ID', '').trim();
    return value.length > 0 ? value : undefined;
}

function grafanaPermissions(): string[] {
    return [...envCsv('FM_GRAFANA_PERMISSIONS', [])];
}

function grafanaServiceToken(): string {
    return (
        envStr('FM_GRAFANA_SERVICE_TOKEN', '').trim() ||
        configRc.serviceAccounts?.grafana?.token?.trim() ||
        ''
    );
}

function grafanaServiceUserId(): string | undefined {
    const value =
        envStr('FM_GRAFANA_SERVICE_USER_ID', '').trim() ||
        configRc.serviceAccounts?.grafana?.userId?.trim() ||
        '';
    return value.length > 0 ? value : undefined;
}

export const NODE_RED_USER: user_t = {
    username: NODE_RED_SERVICE_USERNAME,
    password: '',
    permissions: nodeRedPermissions(),
    group: 'automation_service',
    enabled: false,
    roles: ['none'],
    organizationId: nodeRedOrgId(),
    userId: nodeRedServiceUserId()
};

export const GRAFANA_USER: user_t = {
    username: GRAFANA_SERVICE_USERNAME,
    password: '',
    permissions: grafanaPermissions(),
    group: 'automation_service',
    enabled: false,
    roles: ['none'],
    organizationId: grafanaOrgId(),
    userId: grafanaServiceUserId()
};

export interface ServiceUserSource {
    label: string;
    username: string;
    serviceAccount: ServiceAccountConfig | undefined;
    orgId: string | undefined;
    fallbackPermissions: string[];
    fallbackUserId: string | undefined;
    tokenPresent: boolean;
    /** Maps a stored list to the one to grant; default keeps it as is. */
    upgradePermissions?: (permissions: readonly string[]) => string[];
}

export interface ResolvedServiceUser {
    user: user_t;
    /** false = static fallback identity; callers should retry resolution. */
    fromDirectory: boolean;
}

export function buildFallbackServiceUser(source: ServiceUserSource): user_t {
    return {
        username: source.username,
        password: '',
        permissions: source.fallbackPermissions,
        group: 'automation_service',
        enabled: source.tokenPresent,
        roles: ['none'],
        organizationId: source.orgId,
        userId: source.serviceAccount?.userId ?? source.fallbackUserId
    };
}

// FM_OBS_AUTH_TOKEN, the /metrics scrape key (constant-time compare).
export function isObsAuthToken(token: string): boolean {
    const expected = tuning.observability.authToken;
    return Boolean(expected) && tokensMatch(token, expected);
}

/** What UserTokenAuthService offers its takers. */
export interface UserTokenAuthServiceContract
    extends Pick<
        UserTokenAuthService,
        | 'getNodeRedServiceUser'
        | 'getGrafanaServiceUser'
        | 'authenticateFleetUserToken'
    > {}

@Injectable()
export class UserTokenAuthService implements UserTokenAuthServiceContract {
    private readonly logger = getLogger('authn');

    // Keys run per request: one support-access row per key per window.
    private readonly supportAccessKeysSeen = new BoundedMap<string, true>({
        maxSize: tuning.zitadel.seenLoginTokenCacheMax,
        ttlMs: tuning.zitadel.seenLoginTokenTtlMs
    });

    private readonly supportKeyAudits = new SingleFlight<string, void>(
        'support-key-audit'
    );

    // "Last used" is a hint for people, not an audit trail: one write per key
    // per window is enough and spares the database a write per request.
    private readonly LAST_USED_WINDOW_MS = 5 * 60_000;

    private readonly lastUsedWrites = new BoundedMap<string, true>({
        maxSize: 10_000,
        ttlMs: this.LAST_USED_WINDOW_MS
    });

    private async loadServiceUser(
        source: ServiceUserSource
    ): Promise<ResolvedServiceUser> {
        const fromDirectory =
            await this.tryLoadServiceUserFromDirectory(source);
        if (fromDirectory) return {user: fromDirectory, fromDirectory: true};
        return {user: buildFallbackServiceUser(source), fromDirectory: false};
    }

    private async tryLoadServiceUserFromDirectory(
        source: ServiceUserSource
    ): Promise<user_t | undefined> {
        if (!source.serviceAccount?.userId) return undefined;
        if (!identityDirectory.isManagementApiAvailable()) return undefined;
        try {
            const metadata = await identityDirectory.getServiceUserMetadata(
                source.serviceAccount.userId
            );
            return this.buildServiceUserFromMetadata(
                source,
                metadata.permissions
            );
        } catch (error) {
            this.logger.warn(
                'Failed to get %s service account metadata, using defaults',
                source.label,
                {err: error}
            );
            return undefined;
        }
    }

    private keepPermissions(permissions: readonly string[]): string[] {
        return [...permissions];
    }

    private buildServiceUserFromMetadata(
        source: ServiceUserSource,
        metadataPermissions: string[]
    ): user_t {
        return {
            username: source.username,
            password: '',
            permissions:
                metadataPermissions.length > 0
                    ? (
                          source.upgradePermissions ??
                          this.keepPermissions.bind(this)
                      )(metadataPermissions)
                    : source.fallbackPermissions,
            group: 'automation_service',
            enabled: true,
            roles: ['none'],
            organizationId: source.orgId,
            userId: source.serviceAccount?.userId
        };
    }

    getNodeRedServiceUser(): Promise<ResolvedServiceUser> {
        return this.loadServiceUser({
            label: 'Node-RED',
            username: NODE_RED_SERVICE_USERNAME,
            serviceAccount: configRc.serviceAccounts?.nodered,
            orgId: nodeRedOrgId(),
            fallbackPermissions: nodeRedPermissions(),
            fallbackUserId: nodeRedServiceUserId(),
            tokenPresent: nodeRedServiceToken().length > 0,
            upgradePermissions: upgradeRetiredNodeRedDefault
        });
    }

    async getGrafanaServiceUser(): Promise<user_t> {
        return (
            await this.loadServiceUser({
                label: 'Grafana',
                username: GRAFANA_SERVICE_USERNAME,
                serviceAccount: configRc.serviceAccounts?.grafana,
                orgId: grafanaOrgId(),
                fallbackPermissions: grafanaPermissions(),
                fallbackUserId: grafanaServiceUserId(),
                tokenPresent: grafanaServiceToken().length > 0
            })
        ).user;
    }

    async authenticateFleetUserToken(
        token: string | undefined,
        sourceIp?: string
    ): Promise<user_t | undefined> {
        // The scrape key is no user token: Zitadel would only ever call it inactive.
        if (token && isObsAuthToken(token)) return undefined;
        const user =
            await this.createFleetUserTokenAuthenticator().authenticate(
                token,
                sourceIp
            );
        if (
            user?.organizationId &&
            (await organizationDeletionStreams.isFenced(user.organizationId))
        )
            return undefined;
        return user;
    }

    private createFleetUserTokenAuthenticator(): TokenAuthenticator<user_t> {
        return new TokenAuthenticator<user_t>({
            isRejected: isTokenRejected,
            markRejected: markTokenRejected,
            getCachedUser: (token) => getCachedUser(token) ?? undefined,
            verifyScopedToken: ScopedTokenSigner.verify,
            loadScopedTokenUser: this.loadScopedPatUser.bind(this),
            serviceTokenProviders: this.buildServiceTokenProviders(),
            cacheUser,
            isDevMode: () => DEV_MODE,
            getDevModeUser: this.getUserFromTokenDevMode.bind(this),
            isExternalIdentityProviderConfigured: isZitadelConfigured,
            getInflightExternalAuth: getInflightIntrospection,
            registerInflightExternalAuth: registerInflightIntrospection,
            authenticateExternalToken: authenticateExternalOidcToken,
            hasAccountStanding: this.hasStandingNotingSupportKeys.bind(this),
            incrementCounter: Observability.incrementCounter,
            countAuthFailure,
            warn: (message) => this.logger.warn(message),
            debug: (message) => this.logger.debug(message)
        });
    }

    private buildServiceTokenProviders(): ServiceTokenProvider<user_t>[] {
        return [
            {
                label: 'Node-RED',
                getToken: () => nodeRedServiceToken() || undefined,
                getUser: async () => (await this.getNodeRedServiceUser()).user,
                isEnabled: this.isServiceUserEnabled.bind(this)
            },
            {
                label: 'Grafana',
                getToken: () => grafanaServiceToken() || undefined,
                getUser: this.getGrafanaServiceUser.bind(this),
                isEnabled: this.isServiceUserEnabled.bind(this)
            }
        ];
    }

    private async getUserFromTokenDevMode(
        token: string
    ): Promise<user_t | undefined> {
        try {
            const decoded = DefaultSigner.verify(token);
            if (!decoded || typeof decoded.username !== 'string') {
                this.logger.warn('Invalid dev mode token');
                return undefined;
            }

            const username = decoded.username;
            const result = await store.userList({name: username});
            if (!result?.rows?.length) {
                this.logger.warn('Dev mode user not found: %s', username);
                return undefined;
            }

            const dbUser = result.rows[0];
            if (!dbUser.enabled) {
                this.logger.warn('Dev mode user disabled: %s', username);
                return undefined;
            }

            const permissions = this.parseDevModePermissions(
                dbUser.permissions
            );
            const group = dbUser.group || 'user';
            const isAdmin = permissions.includes('*') || group === 'admin';

            this.logger.info(
                'Dev mode auth: user=%s, group=%s, permissions=%d',
                username,
                group,
                permissions.length
            );
            this.logDevModeFirstLogin({token, username});

            return {
                username,
                password: '',
                permissions,
                group,
                enabled: true,
                roles: [isAdmin ? FLEET_ROLES.ADMIN : FLEET_ROLES.VIEWER],
                // Share the org devices land in, so dev-mode sees its waiting room.
                organizationId: tuning.deviceIngress.defaultOrganizationId,
                userId: username
            };
        } catch (error) {
            this.logger.error('Dev mode auth error', {err: error});
            return undefined;
        }
    }

    private parseDevModePermissions(value: unknown): string[] {
        if (Array.isArray(value)) {
            return value.filter(
                (item): item is string => typeof item === 'string'
            );
        }
        if (typeof value !== 'string') return [];

        try {
            const parsed = JSON.parse(value) as unknown;
            return Array.isArray(parsed)
                ? parsed.filter(
                      (item): item is string => typeof item === 'string'
                  )
                : [];
        } catch {
            return [];
        }
    }

    private logDevModeFirstLogin(input: {
        token: string;
        username: string;
    }): void {
        if (!claimFirstLogin(input.token)) return;
        AuditLogger.logLogin(
            input.username,
            undefined,
            true,
            undefined,
            tuning.deviceIngress.defaultOrganizationId,
            input.username
        );
    }

    private async loadScopedPatUser(
        _token: string,
        tokenId: string
    ): Promise<{user: user_t} | {rejected: ScopedTokenRejection}> {
        const found = await findScopedPat(tokenId);
        if ('rejected' in found) return found;
        const {row} = found;

        // The key's rights are its owner's assignments, narrowed by its boundary.
        const user: user_t = {
            username: row.userId,
            password: '',
            permissions: [],
            group: '',
            enabled: true,
            roles: [FLEET_ROLES.NONE],
            organizationId: row.tenantId,
            userId: row.userId,
            mfaPresent: false,
            credentialId: row.tokenId,
            credentialServiceUserBinding: row.serviceUserBinding ?? undefined,
            credentialPurpose: row.purpose,
            credentialBoundary: row.boundaryScope,
            credentialAudience: row.audience
        };

        this.touchScopedPatLastUsedBestEffort(tokenId);
        Observability.incrementCounter('fm_scoped_pat_used');
        return {user};
    }

    private async hasStandingNotingSupportKeys(user: user_t): Promise<boolean> {
        if (!(await hasAccountStanding(user))) return false;
        await this.noteScopedPatSupportAccess(user);
        return true;
    }

    // Support access: a platform-org admin's key acting in the pinned customer org.
    private async noteScopedPatSupportAccess(user: user_t): Promise<void> {
        if (isSaasDeploymentMode(runtimeMetadata.deploymentMode)) return;
        const {platformOrgId, clientOrgId} = getDeploymentTopology();
        const {credentialId, userId, organizationId} = user;
        if (!credentialId || !userId || !platformOrgId || !clientOrgId) return;
        if (organizationId !== clientOrgId || platformOrgId === clientOrgId)
            return;
        const evictionGeneration = currentEvictionGeneration();
        const key = JSON.stringify([
            credentialId,
            userId,
            platformOrgId,
            clientOrgId,
            evictionGeneration
        ]);
        if (this.supportAccessKeysSeen.get(key)) return;
        try {
            await this.supportKeyAudits.run(key, () =>
                withTimeout(
                    async (signal) => {
                        const persisted =
                            await this.auditScopedPatSupportAccess({
                                user,
                                userId,
                                credentialId,
                                platformOrgId,
                                clientOrgId,
                                signal
                            });
                        signal.throwIfAborted();
                        if (
                            persisted &&
                            evictionGeneration === currentEvictionGeneration()
                        ) {
                            this.supportAccessKeysSeen.set(key, true);
                        }
                    },
                    tuning.zitadel.introspectionTimeoutMs,
                    'scoped-pat-support-audit'
                )
            );
        } catch (error) {
            this.logger.warn(
                'scoped PAT support-access audit failed for %s: %s',
                credentialId,
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
    }

    private async auditScopedPatSupportAccess(input: {
        user: user_t;
        userId: string;
        credentialId: string;
        platformOrgId: string;
        clientOrgId: string;
        signal: AbortSignal;
    }): Promise<boolean> {
        const homeIsPlatformOrg = await identityDirectory.userBelongsToTenant({
            userId: input.userId,
            tenantId: input.platformOrgId
        });
        input.signal.throwIfAborted();
        if (!homeIsPlatformOrg) return false;
        const isPlatformAdmin = await hasPlatformAdminAuthority({
            userId: input.userId,
            organizationId: input.platformOrgId,
            platformOrgId: input.platformOrgId,
            identityDirectory
        });
        input.signal.throwIfAborted();
        if (!isPlatformAdmin) return false;
        await AuditLogger.logLoginEventDurable(
            {
                username: input.user.username,
                actorUserId: input.userId,
                providerSupport: true,
                organizationId: input.clientOrgId
            },
            {
                supportAccess: true,
                homeOrganizationId: input.platformOrgId,
                client: 'scoped_pat',
                // Public token id; a "credential" key name would be redacted.
                keyId: input.credentialId
            }
        );
        return true;
    }

    private touchScopedPatLastUsedBestEffort(tokenId: string): void {
        if (this.lastUsedWrites.get(tokenId)) return;
        this.lastUsedWrites.set(tokenId, true);
        void touchScopedPatLastUsed(tokenId).catch((error) => {
            this.logger.debug(
                'scoped PAT last-used update failed for %s: %s',
                tokenId,
                error instanceof Error ? error.message : String(error)
            );
        });
    }

    private isServiceUserEnabled(user: user_t): boolean {
        return Boolean(user.enabled && user.organizationId);
    }
}

export function getNodeRedServiceUser(): Promise<ResolvedServiceUser> {
    return readyUserTokenAuthService().getNodeRedServiceUser();
}

export async function getGrafanaServiceUser(): Promise<user_t> {
    return readyUserTokenAuthService().getGrafanaServiceUser();
}

export async function authenticateFleetUserToken(
    token: string | undefined,
    sourceIp?: string
): Promise<user_t | undefined> {
    return readyUserTokenAuthService().authenticateFleetUserToken(
        token,
        sourceIp
    );
}
