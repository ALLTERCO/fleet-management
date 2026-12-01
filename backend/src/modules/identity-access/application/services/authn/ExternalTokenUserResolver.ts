import {Injectable} from '@nestjs/common';
import passport from 'passport';

import {
    configRc,
    DEV_MODE,
    isZitadelConfigured,
    runtimeMetadata,
    tuning
} from '../../../../../platform/config';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import {zitadelPublicIssuerUrl} from '../../../../../platform/config/services/configZitadel.service';
import {oidcUserinfoEndpoint} from '../../../../../platform/config/utils/configOidcEndpoints.util';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';
import {
    TimeoutError,
    withTimeout
} from '../../../../../platform/shared/services/withTimeout';
import {truncateErrorForLog} from '../../../../../platform/shared/utils/truncateErrorForLog';
import {AuthContextRejectedError} from '../../types/identityAccessAuthContextRejectedError.types';
import {
    FLEET_ROLES,
    resolveAuthContext,
    resolveAuthenticatedOrganizationId
} from '../../utils/authz/coarse';
import {getDeploymentTopology, identityDirectory} from '../../utils/identity';
import * as AuditLogger from '../ports/auditSink.slot';
import {readyExternalTokenUserResolver} from '../ports/externalTokenUserResolver.slot';
import {
    cacheUser,
    claimFirstLogin,
    currentEvictionGeneration,
    hashToken,
    markTokenRejected,
    USERINFO_CACHE_TTL_MS,
    unmarkTokenRejected,
    userinfoCacheStore
} from '../user/cache';
import {
    buildAuthenticatedIdentity,
    countAuthFailure,
    readEmailClaims
} from './TokenAuthenticator';
import {
    assertFleetTokenBinding,
    classifyTokenClient,
    type TokenClient
} from './TokenBinding';

import type {user_t} from '../../../../../platform/rpc/types';

interface IntrospectionResult {
    token: string;
    err?: Error;
    claims?: Record<string, unknown>;
    evictionGeneration: number;
    // Aborted when the caller already timed out and counted this attempt.
    signal?: AbortSignal;
    sourceIp?: string;
}

interface TrustedOrganizationInput {
    claims: Record<string, unknown>;
    userinfo: Record<string, unknown> | null;
    userId: string;
}

interface ProjectBindingInput {
    claims: Record<string, unknown>;
    userinfo: Record<string, unknown> | null;
    userId: string;
    organizationId: string;
    fleetProjectId: string;
}

interface AccessContextResult {
    effectiveOrganizationId: string;
    isPlatformAdmin: boolean;
}

/** What ExternalTokenUserResolver offers its takers. */
export interface ExternalTokenUserResolverContract
    extends Pick<
        ExternalTokenUserResolver,
        | 'authenticateExternalOidcToken'
        | 'resolveIntrospectionResult'
        | 'rejectAuthContextFailure'
        | 'fetchUserinfo'
        | 'authenticateDeletionReceiptToken'
    > {}

@Injectable()
export class ExternalTokenUserResolver
    implements ExternalTokenUserResolverContract
{
    private readonly logger = getLogger('authn');

    private readonly ZITADEL_STRATEGY = 'zitadel-introspection';

    private readonly supportLoginAudits = new SingleFlight<string, void>(
        'support-login-audit'
    );

    private readonly supportLoginsSeen = new BoundedMap<string, true>({
        maxSize: tuning.zitadel.seenLoginTokenCacheMax,
        ttlMs: tuning.zitadel.seenLoginTokenTtlMs
    });

    // Times the full introspection (Zitadel round-trip + claim resolution) into the
    // slow-RPC ring as 'Auth.Introspect', so a slow login surfaces in the same Slow
    // Operations view as everything else.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async authenticateExternalOidcToken(
        token: string,
        sourceIp?: string
    ): Promise<user_t | undefined> {
        const startedAt = performance.now();
        this.observabilityRecorder.setGauge(
            'auth_inflight',
            this.observabilityRecorder.getGauge('auth_inflight') + 1
        );
        // Captured before the Zitadel round-trip: a revoke that evicts the cache
        // mid-introspection bumps this, fencing off the late write.
        const evictionGeneration = currentEvictionGeneration();
        try {
            // Bound the Zitadel round-trip: passport's introspection has no timeout
            // of its own, so a hung IdP would otherwise stall every fresh auth
            // forever. On timeout this rejects, taking the same failure path the
            // caller already handles for any other introspection error.
            return await withTimeout(
                (signal) =>
                    this.runIntrospection(
                        token,
                        evictionGeneration,
                        signal,
                        sourceIp
                    ),
                tuning.zitadel.introspectionTimeoutMs,
                'zitadel-introspection'
            );
        } catch (error) {
            if (error instanceof TimeoutError)
                countAuthFailure('login_server_error');
            throw error;
        } finally {
            this.observabilityRecorder.setGauge(
                'auth_inflight',
                Math.max(
                    0,
                    this.observabilityRecorder.getGauge('auth_inflight') - 1
                )
            );
            this.observabilityRecorder.noteRpcCompletion({
                method: 'Auth.Introspect',
                ms: performance.now() - startedAt,
                senderType: 'user'
            });
        }
    }

    private runIntrospection(
        token: string,
        evictionGeneration: number,
        signal: AbortSignal,
        sourceIp: string | undefined
    ): Promise<user_t | undefined> {
        const startedAt = performance.now();
        return new Promise<user_t | undefined>((resolve, reject) => {
            passport.authenticate(
                this.ZITADEL_STRATEGY,
                {session: false},
                async (err: Error, claims: Record<string, unknown>) => {
                    this.noteAuthPhase('Auth.IdpIntrospection', startedAt);
                    try {
                        const result = await this.resolveIntrospectionResult({
                            token,
                            err,
                            claims,
                            evictionGeneration,
                            signal,
                            sourceIp
                        });
                        return resolve(result);
                    } catch (error) {
                        return reject(error);
                    }
                }
            )({headers: {authorization: `bearer ${token}`}});
        });
    }

    // Exported for tests.
    async resolveIntrospectionResult({
        token,
        err,
        claims,
        evictionGeneration,
        signal,
        sourceIp
    }: IntrospectionResult): Promise<user_t | undefined> {
        if (err) return this.rejectTransientIntrospectionError(err, signal);
        signal?.throwIfAborted();
        if (!claims) return this.rejectMissingClaims(token, sourceIp);

        unmarkTokenRejected(token);
        return this.buildUserFromClaims(
            token,
            claims,
            evictionGeneration,
            signal
        );
    }

    private rejectTransientIntrospectionError(
        error: Error,
        signal: AbortSignal | undefined
    ): never {
        this.logger.error(
            'Introspection error (transient): %j',
            truncateErrorForLog(error)
        );
        this.observabilityRecorder.incrementCounter('auth_transient_errors');
        if (!signal?.aborted) countAuthFailure('login_server_error');
        throw error;
    }

    // No claims = Zitadel answered "not active" (unauthenticated), not a server
    // error: return undefined so callers close the socket instead of seeing a throw.
    // A client's dead token: WARN like the other refusals; markTokenRejected answers its retries.
    private rejectMissingClaims(
        token: string,
        sourceIp: string | undefined
    ): undefined {
        this.logger.warn('Token introspection failed - no claims returned');
        countAuthFailure('token_inactive');
        markTokenRejected(token);
        AuditLogger.logLogin(
            'unknown',
            sourceIp,
            false,
            'Token introspection failed'
        );
        return undefined;
    }

    private async buildUserFromClaims(
        token: string,
        claims: Record<string, unknown>,
        evictionGeneration: number,
        signal?: AbortSignal
    ): Promise<user_t | undefined> {
        try {
            const userinfo = await this.measureAuthPhase('Auth.Userinfo', () =>
                this.fetchUserinfoWithCache(token)
            );
            const identity = buildAuthenticatedIdentity({claims, userinfo});
            const organizationId = await this.measureAuthPhase(
                'Auth.Organization',
                () =>
                    this.resolveTrustedOrganization({
                        claims,
                        userinfo,
                        userId: identity.userId
                    })
            );
            const topology = getDeploymentTopology();
            const fleetProjectId = await this.measureAuthPhase(
                'Auth.ProjectScope',
                () => identityDirectory.getDeploymentRoleScopeId()
            );

            const bound = this.projectBindingHolds({
                claims,
                userinfo,
                userId: identity.userId,
                organizationId,
                fleetProjectId
            });
            if (!bound) return undefined;
            const tokenClient = classifyTokenClient(claims);
            if (tokenClient.kind === 'refused') {
                return this.rejectTokenClient(token, {
                    userId: identity.userId,
                    reason: tokenClient.reason
                });
            }

            if (
                isSaasDeploymentMode(runtimeMetadata.deploymentMode) &&
                (!topology.clientOrgId ||
                    organizationId !== topology.clientOrgId)
            ) {
                return this.rejectTokenClient(token, {
                    userId: identity.userId,
                    reason: 'org_mismatch'
                });
            }

            const roleContext = await this.measureAuthPhase(
                'Auth.Context',
                () =>
                    this.resolveAccessContext({
                        userId: identity.userId,
                        organizationId
                    })
            );

            signal?.throwIfAborted();
            await this.logFirstLogin({
                token,
                userId: identity.userId,
                username: identity.username,
                organizationId: roleContext.effectiveOrganizationId,
                homeOrganizationId: organizationId,
                isPlatformAdmin: roleContext.isPlatformAdmin,
                client: tokenClient.kind,
                evictionGeneration,
                signal
            });
            signal?.throwIfAborted();
            this.logger.info('User %s authenticated', identity.username);
            this.observabilityRecorder.incrementCounter('auth_successes');

            const user: user_t = {
                username: identity.username,
                password: '',
                // Rights come from Fleet assignments; the token role carries none.
                permissions: [],
                group: '',
                enabled: true,
                roles: [FLEET_ROLES.NONE],
                organizationId: roleContext.effectiveOrganizationId,
                tenantPinned: topology.clientOrgId !== undefined,
                isPlatformAdmin: roleContext.isPlatformAdmin,
                userId: identity.userId,
                displayName: identity.displayName,
                ...readEmailClaims({claims, userinfo}),
                mfaPresent: identity.mfaPresent,
                ...this.mcpOAuthCredential(tokenClient, identity.expiresAt)
            };

            this.cacheAuthenticatedUser(
                token,
                user,
                identity.expiresAt,
                evictionGeneration
            );
            return user;
        } catch (error) {
            this.logger.error(
                'External auth failed after introspection: %j',
                truncateErrorForLog(error)
            );
            this.observabilityRecorder.incrementCounter(
                'auth_transient_errors'
            );
            throw error;
        }
    }

    private async measureAuthPhase<T>(
        method: string,
        operation: () => Promise<T>
    ): Promise<T> {
        const startedAt = performance.now();
        try {
            return await operation();
        } finally {
            this.noteAuthPhase(method, startedAt);
        }
    }

    private noteAuthPhase(method: string, startedAt: number): void {
        this.observabilityRecorder.noteRpcCompletion({
            method,
            ms: performance.now() - startedAt,
            senderType: 'user'
        });
    }

    private async resolveTrustedOrganization({
        claims,
        userinfo,
        userId
    }: TrustedOrganizationInput): Promise<string> {
        const topology = getDeploymentTopology();
        const organizationId = await resolveAuthenticatedOrganizationId({
            claims,
            userinfo,
            userId,
            pinnedOrgId: topology.clientOrgId,
            fallbackOrganizations: [
                {
                    organizationId: topology.clientOrgId,
                    reason: 'tenant'
                },
                {
                    organizationId: topology.platformOrgId,
                    reason: 'platform'
                }
            ],
            userBelongsToTenant: (candidateUserId, tenantId) =>
                identityDirectory.userBelongsToTenant({
                    userId: candidateUserId,
                    tenantId
                })
        });

        if (!organizationId) {
            this.logger.warn(
                'JWT has no trusted org context (sub=%s); rejecting',
                userId
            );
            countAuthFailure('org_missing');
            throw new Error('JWT missing organizationId');
        }
        return organizationId;
    }

    // A token bound to another project is a bad token, not an outage: the caller
    // answers it as unauthenticated.
    private projectBindingHolds({
        claims,
        userinfo,
        userId,
        organizationId,
        fleetProjectId
    }: ProjectBindingInput): boolean {
        const topology = getDeploymentTopology();
        const tenantPinnedToken =
            topology.clientOrgId !== undefined &&
            organizationId === topology.clientOrgId;
        const platformOrgToken =
            topology.platformOrgId !== undefined &&
            organizationId === topology.platformOrgId;

        try {
            assertFleetTokenBinding(claims, userinfo, fleetProjectId, {
                allowMissingProjectBinding:
                    tenantPinnedToken || platformOrgToken
            });
            return true;
        } catch (error) {
            this.logger.warn(
                '%s (sub=%s, project=%s); rejecting',
                (error as Error).message,
                userId,
                fleetProjectId
            );
            countAuthFailure('project_mismatch');
            return false;
        }
    }

    // The client is read from the introspection answer alone, so the refusal is
    // final for this token.
    private rejectTokenClient(
        token: string,
        refusal: {userId: string; reason: string}
    ): undefined {
        this.logger.warn(
            'Token issued to a client Fleet does not accept (%s, sub=%s); rejecting',
            refusal.reason,
            refusal.userId
        );
        countAuthFailure('client_refused');
        markTokenRejected(token);
        return undefined;
    }

    // A browser login for MCP is confined like an MCP key: its audience names the
    // level, the client id stands in for the key id, and streams end at its expiry.
    private mcpOAuthCredential(
        client: TokenClient,
        expiresAtSec: number | undefined
    ): Pick<
        user_t,
        'credentialAudience' | 'credentialClientId' | 'credentialExpiresAtMs'
    > {
        if (client.kind !== 'mcp') return {};
        return {
            credentialAudience: [`mcp:${client.level}`],
            credentialClientId: client.clientId,
            ...(expiresAtSec === undefined
                ? {}
                : {credentialExpiresAtMs: expiresAtSec * 1000})
        };
    }

    private async resolveAccessContext({
        userId,
        organizationId
    }: {
        userId: string;
        organizationId: string;
    }): Promise<AccessContextResult> {
        const authContext = await resolveAuthContext({
            userId,
            authOrgId: organizationId,
            topology: getDeploymentTopology(),
            identityDirectory
        });

        if (!authContext.ok) {
            this.rejectAuthContextFailure({
                reason: authContext.reason,
                organizationId
            });
        }

        return {
            effectiveOrganizationId: authContext.context.effectiveOrgId,
            isPlatformAdmin: authContext.context.isPlatformAdmin
        };
    }

    // Exported for tests.
    rejectAuthContextFailure(input: {
        reason: 'org_mismatch';
        organizationId: string;
    }): never {
        const topology = getDeploymentTopology();
        this.logger.warn(
            'JWT org mismatch — pinned to %s, got %s; rejecting',
            topology.clientOrgId,
            input.organizationId
        );
        countAuthFailure('org_mismatch');
        throw new AuthContextRejectedError(input.reason, 'JWT org mismatch');
    }

    private async fetchUserinfoWithCache(
        accessToken: string
    ): Promise<Record<string, unknown> | null> {
        const cacheKey = hashToken(accessToken);
        const now = Date.now();
        const cached = userinfoCacheStore().get(cacheKey);
        if (cached && now - cached.fetchedAt < USERINFO_CACHE_TTL_MS) {
            this.logger.debug('Userinfo cache hit');
            this.observabilityRecorder.incrementCounter('auth_cache_hits');
            this.observabilityRecorder.incrementCounter(
                'auth_userinfo_cache_hits'
            );
            return cached.data;
        }

        this.observabilityRecorder.incrementCounter('auth_cache_misses');
        this.observabilityRecorder.incrementCounter(
            'auth_userinfo_cache_misses'
        );
        const oidcBackend = configRc.oidc?.backend;
        if (!oidcBackend) return null;

        const userinfo = await this.fetchUserinfo(
            oidcUserinfoEndpoint(oidcBackend),
            accessToken
        );
        if (!userinfo) return null;

        userinfoCacheStore().set(cacheKey, {data: userinfo, fetchedAt: now});
        this.logger.debug(
            'Userinfo fetched and cached (keys: %s)',
            Object.keys(userinfo).join(', ')
        );
        return userinfo;
    }

    async fetchUserinfo(
        userinfoUrl: string,
        accessToken: string
    ): Promise<Record<string, unknown> | null> {
        try {
            const response = await fetch(userinfoUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    Accept: 'application/json'
                },
                // Bound a hung IdP so an unresponsive userinfo endpoint can't stall
                // the auth request forever.
                signal: AbortSignal.timeout(
                    tuning.zitadel.userinfoFetchTimeoutMs
                )
            });
            if (!response.ok) {
                this.logger.warn(
                    'Failed to fetch userinfo: %d',
                    response.status
                );
                return null;
            }
            return (await response.json()) as Record<string, unknown>;
        } catch (error) {
            this.logger.warn('Error fetching userinfo', {err: error});
            return null;
        }
    }

    private async logFirstLogin(input: {
        token: string;
        userId: string;
        username: string;
        organizationId: string;
        homeOrganizationId: string;
        isPlatformAdmin: boolean;
        client: TokenClient['kind'];
        evictionGeneration: number;
        signal?: AbortSignal;
    }): Promise<void> {
        // Support access: a platform-org admin let into the pinned customer org.
        const {platformOrgId, clientOrgId} = getDeploymentTopology();
        const supportAccess =
            input.isPlatformAdmin &&
            platformOrgId !== undefined &&
            input.homeOrganizationId === platformOrgId &&
            input.organizationId === clientOrgId &&
            platformOrgId !== clientOrgId;
        const login = {
            username: input.username,
            actorUserId: input.userId,
            providerSupport: input.isPlatformAdmin,
            organizationId: input.organizationId
        };
        if (!supportAccess) {
            if (claimFirstLogin(input.token))
                void AuditLogger.logLoginEvent(login);
            return;
        }
        const params = {
            supportAccess: true,
            homeOrganizationId: input.homeOrganizationId,
            client: input.client
        };
        const key = JSON.stringify([
            hashToken(input.token),
            input.userId,
            input.organizationId,
            input.homeOrganizationId,
            input.client,
            input.evictionGeneration
        ]);
        await this.supportLoginAudits.run(key, () =>
            withTimeout(
                async (signal) => {
                    input.signal?.throwIfAborted();
                    if (this.supportLoginsSeen.has(key)) return;
                    await AuditLogger.logLoginEventDurable(login, params);
                    signal.throwIfAborted();
                    input.signal?.throwIfAborted();
                    if (
                        input.evictionGeneration === currentEvictionGeneration()
                    ) {
                        this.supportLoginsSeen.set(key, true);
                        claimFirstLogin(input.token);
                    }
                },
                tuning.zitadel.introspectionTimeoutMs,
                'support-login-audit'
            )
        );
    }

    private cacheAuthenticatedUser(
        token: string,
        user: user_t,
        expiresAt: number | undefined,
        evictionGeneration: number
    ): void {
        // Rights are not in the cached user: the shape is loaded per request from
        // the versioned authz cache, so a later grant still takes effect at once.
        cacheUser(token, user, expiresAt, {evictionGeneration});
    }

    async authenticateDeletionReceiptToken(
        token: string
    ): Promise<{subject: string; issuer: string} | undefined> {
        const issuer = zitadelPublicIssuerUrl();
        if (
            DEV_MODE ||
            !isZitadelConfigured() ||
            !issuer ||
            !token ||
            token.length > 16384
        )
            return undefined;
        return withTimeout(
            async (signal) => {
                const claims = await new Promise<
                    Record<string, unknown> | undefined
                >((resolve, reject) => {
                    passport.authenticate(
                        this.ZITADEL_STRATEGY,
                        {session: false},
                        (
                            error: Error | null,
                            value: Record<string, unknown> | undefined
                        ) => {
                            if (error) reject(error);
                            else resolve(value);
                        }
                    )({headers: {authorization: `bearer ${token}`}});
                });
                signal.throwIfAborted();
                if (!claims || classifyTokenClient(claims).kind !== 'session')
                    return undefined;
                const backend = configRc.oidc?.backend;
                if (!backend) return undefined;
                const userinfo = await this.fetchUserinfo(
                    oidcUserinfoEndpoint(backend),
                    token
                );
                signal.throwIfAborted();
                if (!userinfo) return undefined;
                const identity = buildAuthenticatedIdentity({claims, userinfo});
                const projectId =
                    await identityDirectory.getDeploymentRoleScopeId();
                if (!projectId) return undefined;
                assertFleetTokenBinding(claims, userinfo, projectId);
                const kind = await identityDirectory.getUserKind(
                    identity.userId
                );
                if (
                    !kind ||
                    kind.machine ||
                    !(await identityDirectory.userAccountActive(
                        identity.userId
                    ))
                )
                    return undefined;
                signal.throwIfAborted();
                return {subject: identity.userId, issuer};
            },
            tuning.zitadel.introspectionTimeoutMs,
            'organization-deletion-receipt'
        );
    }
}

export async function authenticateExternalOidcToken(
    token: string,
    sourceIp?: string
): Promise<user_t | undefined> {
    return readyExternalTokenUserResolver().authenticateExternalOidcToken(
        token,
        sourceIp
    );
}

export async function resolveIntrospectionResult(
    result: IntrospectionResult
): Promise<user_t | undefined> {
    return readyExternalTokenUserResolver().resolveIntrospectionResult(result);
}

export function rejectAuthContextFailure(input: {
    reason: 'org_mismatch';
    organizationId: string;
}): never {
    return readyExternalTokenUserResolver().rejectAuthContextFailure(input);
}

export async function fetchUserinfo(
    userinfoUrl: string,
    accessToken: string
): Promise<Record<string, unknown> | null> {
    return readyExternalTokenUserResolver().fetchUserinfo(
        userinfoUrl,
        accessToken
    );
}

export async function authenticateDeletionReceiptToken(
    token: string
): Promise<{subject: string; issuer: string} | undefined> {
    return readyExternalTokenUserResolver().authenticateDeletionReceiptToken(
        token
    );
}
