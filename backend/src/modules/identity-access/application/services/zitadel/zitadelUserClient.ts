// Zitadel user domain: CRUD/lookup/lifecycle/metadata/machine-users/PATs,
// project-role authorizations, and administrator queries. Free functions over
// the facade's http context. Swappable sibling ops (getUserMetadata,
// listAuthorizationsForUser, getUserResourceOwner, setUserMetadata, deleteUser)
// route through `svc` so test method-swaps on the singleton stay visible.

import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {
    DEV_MODE,
    runtimeMetadata,
    tuning
} from '../../../../../platform/config';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import {
    fmPlatformAdminRole,
    zitadelHttpTimeoutMs,
    zitadelListPageSize
} from '../../../../../platform/config/services/configZitadel.service';
import {
    isSecretName,
    redactSecretsInText,
    stripUrlUserinfo
} from '../../../../../platform/config/utils/configRedact.util';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {runBoundedParallel} from '../../../../../platform/shared/services/runBoundedParallel';
import {redactCredentialUrl} from '../../../../../platform/shared/utils/redaction';
import {
    isResourceNotFound,
    type RpcCallError
} from '../../../../../types/api/errors';
import {
    defaultPatExpirationDate,
    type FleetProjectRef,
    type FleetUserMetadata,
    METADATA_KEYS,
    type ServiceUserCredentialBinding,
    validateId,
    type ZitadelHttpContext,
    type ZitadelUser,
    type ZitadelV2User
} from './zitadelHttp';

import type {
    UserAccountStanding,
    UserKind
} from '../../types/identity/IdentityDirectory';

// Metadata reads per service-user list; keeps one list from flooding Zitadel.
const MACHINE_USER_METADATA_CONCURRENCY = 8;

// Synthetic admin returned by listUsers() when DEV_MODE is on and Zitadel
// isn't running. Lets the Share modal + seed Persona assignment work without
// a Zitadel container.
export const DEV_ADMIN_USER: ZitadelUser = {
    userId: 'dev-admin',
    userName: 'admin',
    email: 'admin@dev.local',
    firstName: 'Dev',
    lastName: 'Admin',
    displayName: 'Dev Admin',
    state: 'ACTIVE'
};

export interface CreateMachineUserParams {
    userName: string;
    name: string;
    description?: string;
    // FM tenant id stamped into metadata; omit for instance-shared (provider support).
    organizationId?: string;
}

export interface CreateMachineUserResult {
    userId: string;
    userName: string;
}

export interface PersonalAccessToken {
    tokenId: string;
    token: string;
    expirationDate?: string;
}

export interface ZitadelV2Authorization {
    id: string;
    project: {
        id: string;
        name?: string;
        organizationId: string;
    };
    organization?: {
        id?: string;
    };
    user: {
        id: string;
        preferredLoginName?: string;
    };
    roles?: Array<{
        key: string;
    }>;
}

// Sibling ops that tests swap on the singleton — must be reached via `svc`.
type UserFacade = ZitadelHttpContext & {
    getUserMetadata(
        userId: string,
        options?: {required?: boolean}
    ): Promise<FleetUserMetadata>;
    listAuthorizationsForUser(
        userId: string
    ): Promise<ZitadelV2Authorization[]>;
    getUserResourceOwner(userId: string): Promise<string | null>;
    setUserMetadata(
        userId: string,
        metadata: Partial<FleetUserMetadata>
    ): Promise<void>;
    deleteUser(userId: string): Promise<void>;
};

async function getFleetProject(
    svc: ZitadelHttpContext
): Promise<FleetProjectRef> {
    return svc.getFleetProject();
}

export async function getFleetProjectId(
    svc: ZitadelHttpContext
): Promise<string> {
    return (await getFleetProject(svc)).projectId;
}

export async function listAuthorizationsForUser(
    svc: ZitadelHttpContext,
    userId: string
): Promise<ZitadelV2Authorization[]> {
    const response = await svc.request<{
        authorizations?: ZitadelV2Authorization[];
    }>(
        'POST',
        '/zitadel.authorization.v2.AuthorizationService/ListAuthorizations',
        {
            pagination: {limit: zitadelListPageSize()},
            filters: [{inUserIds: {ids: [userId]}}]
        }
    );

    return response.authorizations ?? [];
}

// Proto3 JSON leaves out an empty list, so a missing list is "none"; the
// reported total is what tells a short read from the end of the list.
function zitadelListPage<T>(list: unknown, what: string): T[] {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) {
        throw RpcError.OperationFailed(what, 'list field is not an array');
    }
    return list as T[];
}

function assertZitadelListComplete(
    read: number,
    reportedTotal: unknown,
    what: string
): void {
    if (reportedTotal === undefined || reportedTotal === null) return;
    const total = Number(reportedTotal);
    if (!Number.isFinite(total)) {
        throw RpcError.OperationFailed(what, 'total is not a number');
    }
    if (read < total) {
        throw RpcError.OperationFailed(what, `read ${read} of ${total}`);
    }
}

// Every authorization of one project the service account can see, over all
// pages. The server-side project filter keeps a shared Zitadel's list small.
async function listAuthorizationPages(
    svc: ZitadelHttpContext,
    projectId: string
): Promise<ZitadelV2Authorization[]> {
    const limit = zitadelListPageSize();
    const all: ZitadelV2Authorization[] = [];
    const seen = new Set<string>();
    for (let offset = 0; ; offset += limit) {
        const response = await svc.request<{
            authorizations?: unknown;
            pagination?: {totalResult?: unknown};
        }>(
            'POST',
            '/zitadel.authorization.v2.AuthorizationService/ListAuthorizations',
            {
                pagination: {limit, offset},
                filters: [{projectId: {id: projectId}}]
            }
        );
        const page = zitadelListPage<ZitadelV2Authorization>(
            response.authorizations,
            'list authorizations'
        );
        // A repeated id means the list moved under us; fail rather than skip one.
        for (const authorization of page) {
            if (seen.has(authorization.id)) {
                throw RpcError.OperationFailed('list authorizations');
            }
            seen.add(authorization.id);
        }
        all.push(...page);
        if (page.length < limit) {
            assertZitadelListComplete(
                all.length,
                response.pagination?.totalResult,
                'list authorizations'
            );
            return all;
        }
    }
}

export interface ProjectRoleHolder {
    userId: string;
    userName: string;
    roleKeys: string[];
}

// Every user, person or machine, holding a Fleet project role granted in one
// organization.
export async function listProjectRoleHolders(
    svc: ZitadelHttpContext,
    input: {projectId: string; organizationId: string}
): Promise<ProjectRoleHolder[]> {
    return projectRoleHolders(
        await listAuthorizationPages(svc, input.projectId),
        input.projectId,
        input.organizationId
    );
}

// One reading of "the Fleet roles a user holds" for both readers above.
function projectRoleHolders(
    authorizations: ZitadelV2Authorization[],
    projectId: string,
    restrictToOrgId: string | undefined
): ProjectRoleHolder[] {
    const byUser = new Map<string, ProjectRoleHolder>();
    for (const authorization of authorizations) {
        if (authorization.project.id !== projectId) continue;
        if (
            restrictToOrgId !== undefined &&
            authorizationOrganizationId(authorization) !== restrictToOrgId
        ) {
            continue;
        }
        const {user} = authorization;
        const holder = byUser.get(user.id) ?? {
            userId: user.id,
            userName: user.preferredLoginName || user.id,
            roleKeys: []
        };
        holder.roleKeys = [
            ...new Set([
                ...holder.roleKeys,
                ...authorizationRoleKeys([authorization])
            ])
        ];
        byUser.set(user.id, holder);
    }
    return [...byUser.values()];
}

function parseServiceUserCredentialBinding(
    value: string
): ServiceUserCredentialBinding {
    const binding: unknown = JSON.parse(
        Buffer.from(value, 'base64').toString('utf8')
    );
    if (
        !binding ||
        typeof binding !== 'object' ||
        !('version' in binding) ||
        binding.version !== 1 ||
        !('organizationId' in binding) ||
        typeof binding.organizationId !== 'string' ||
        !binding.organizationId ||
        !('epoch' in binding) ||
        typeof binding.epoch !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
            binding.epoch
        )
    )
        throw new Error('Invalid service user credential binding');
    return {
        version: 1,
        organizationId: binding.organizationId,
        epoch: binding.epoch
    };
}

function authorizationOrganizationId(
    authorization: ZitadelV2Authorization
): string {
    return (
        authorization.organization?.id ?? authorization.project.organizationId
    );
}

function authorizationRoleKeys(
    authorizations: ZitadelV2Authorization[]
): string[] {
    const roleKeys = authorizations.flatMap((authorization) =>
        (authorization.roles ?? []).map((role) => role.key.toLowerCase())
    );
    return [...new Set(roleKeys)];
}

// List human users. tenantId narrows results to one Zitadel resourceOwner;
// pass undefined only from provider support paths.
export interface OrganizationExportMembersQuery {
    organizationId: string;
    kind: 'human' | 'machine';
    offset: number;
    expectedTotal?: string;
    expectedSequence?: string;
    includeDetails?: boolean;
    signal?: AbortSignal;
}

export interface OrganizationExportMember extends ZitadelUser {
    organizationId: string;
    kind: 'human' | 'machine';
    description?: string;
    createdAt?: string;
    updatedAt?: string;
    sourceSequence?: string;
    profile?: NonNullable<ZitadelV2User['human']>['profile'];
    phone?: NonNullable<ZitadelV2User['human']>['phone'];
    emailVerified?: boolean;
    metadata?: Record<string, string>;
    authorizations?: ZitadelV2Authorization[];
}

export interface OrganizationExportMembersPage {
    members: OrganizationExportMember[];
    total: string;
    sequence: string;
    scanned: number;
    nextOffset: number | null;
}

function exportProviderFailure(): never {
    throw RpcError.OperationFailed('organization_export_members');
}

function exportUnsigned(value: unknown): string {
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) {
        return exportProviderFailure();
    }
    return value;
}

export interface OrganizationAuthorizationPurgeInput {
    organizationId: string;
    signal: AbortSignal;
    assertFence(): Promise<void>;
}

export async function listUsers(
    svc: ZitadelHttpContext,
    tenantId?: string
): Promise<ZitadelUser[]> {
    if (!svc.isConfigured()) {
        return DEV_MODE ? [DEV_ADMIN_USER] : [];
    }

    const queries: Array<Record<string, unknown>> = [
        {typeQuery: {type: 'TYPE_HUMAN'}}
    ];
    if (tenantId) {
        queries.push({organizationIdQuery: {organizationId: tenantId}});
    }
    const response = await svc.request<{
        result?: ZitadelV2User[];
    }>('POST', '/v2/users', {
        query: {limit: zitadelListPageSize()},
        queries
    });

    return (response.result || []).map((user) => svc.normalizeUser(user));
}

// ListUsers filters for service users tagged with one tenant. Callers still
// confirm the tag from each user's own metadata.
function organizationTagQueries(
    organizationId: string
): Array<Record<string, unknown>> {
    return [
        {
            metadataKeyFilter: {
                key: METADATA_KEYS.ORGANIZATION_ID,
                method: 'TEXT_FILTER_METHOD_EQUALS'
            }
        },
        {
            metadataValueFilter: {
                value: Buffer.from(organizationId).toString('base64'),
                method: 'BYTE_FILTER_METHOD_EQUALS'
            }
        }
    ];
}

// Zitadel keeps owner and grants on a stopped account, so the state decides.
const SIGN_IN_ALLOWED_STATES: ReadonlySet<string> = new Set([
    'USER_STATE_ACTIVE',
    'USER_STATE_INITIAL'
]);

// Account gate for authority used without a live sign-in (schedules, jobs).
export async function userAccountActive(
    svc: ZitadelHttpContext,
    userId: string
): Promise<boolean> {
    if (!svc.isConfigured()) return !tenantAuthorityRequired();
    validateId(userId, 'userId');
    try {
        const resp = await svc.request<{user?: {state?: string}}>(
            'GET',
            `/v2/users/${userId}`
        );
        return SIGN_IN_ALLOWED_STATES.has(resp.user?.state ?? '');
    } catch (err) {
        if (isResourceNotFound(err as RpcCallError)) return false;
        throw err;
    }
}

// Tenant gate. Humans match by resourceOwner; FM service users match
// by fleet_organization_id metadata. With no tenant authority, fail closed
// in multi-tenant (SaaS) modes; OSS is single-tenant so it may pass.
export async function userBelongsToTenant(
    svc: UserFacade,
    userId: string,
    tenantId: string
): Promise<boolean> {
    if (!svc.isConfigured()) return !tenantAuthorityRequired();
    const owner = await svc.getUserResourceOwner(userId);
    if (owner !== null && owner === tenantId) return true;
    if (tenantAuthorityRequired()) return false;
    const metadata = await svc.getUserMetadata(userId);
    return metadata.organizationId === tenantId;
}

// SaaS modes are multi-tenant and
// require an external tenant authority; OSS is single-tenant and does not.
function tenantAuthorityRequired(): boolean {
    return isSaasDeploymentMode(runtimeMetadata.deploymentMode);
}

function serviceIdentityName(tenantId: string, localName: string): string {
    // Preserve Go-style simple lowercase for sigma and dotted-I mappings.
    const folded = Array.from(localName, (character) =>
        Array.from(character.toLowerCase()).slice(0, 1).join('')
    ).join('');
    const digest = createHash('sha256')
        .update(JSON.stringify([tenantId, folded]))
        .digest('hex');
    return `fm-service-${digest}`;
}

export async function listPersonalAccessTokens(
    svc: ZitadelHttpContext,
    userId: string
): Promise<
    Array<{tokenId: string; expirationDate?: string; creationDate?: string}>
> {
    validateId(userId, 'userId');
    if (!svc.isConfigured()) throw new Error('Zitadel not configured');
    const response = await svc.request<{
        result?: Array<{
            id: string;
            userId?: string;
            expirationDate?: string;
            creationDate?: string;
        }>;
    }>('POST', '/v2/users/pats/search', {
        pagination: {limit: zitadelListPageSize()},
        filters: [
            {
                userIdFilter: {
                    id: userId,
                    method: 'TEXT_FILTER_METHOD_EQUALS'
                }
            }
        ]
    });
    return (response.result ?? []).map((t) => ({
        tokenId: t.id,
        expirationDate: t.expirationDate,
        creationDate: t.creationDate
    }));
}

export interface AdministratorRecord {
    userId: string;
    preferredLoginName?: string;
    organizationId?: string;
    organizationName?: string;
    roles: string[];
    creationDate?: string;
}

export async function listOrganizationAdministrators(
    svc: ZitadelHttpContext,
    organizationId: string
): Promise<AdministratorRecord[]> {
    if (!organizationId) return [];
    return listAdministratorsByQuery(svc, {
        pagination: {limit: zitadelListPageSize()},
        filters: [{resource: {organizationId}}]
    });
}

// Fail closed: a lookup error must never read as "not an instance admin".
export async function userHoldsInstanceAdministratorRole(
    svc: ZitadelHttpContext,
    userId: string
): Promise<boolean> {
    if (!svc.isConfigured()) {
        if (tenantAuthorityRequired()) {
            throw RpcError.OperationFailed(
                'instance administrator lookup',
                'Zitadel not configured'
            );
        }
        return false;
    }
    validateId(userId, 'userId');
    try {
        const admins = await listAdministratorsByQuery(svc, {
            pagination: {limit: 1},
            filters: [
                {resource: {instance: true}},
                {inUserIdsFilter: {ids: [userId]}}
            ]
        });
        return admins.some((admin) => admin.userId === userId);
    } catch (error) {
        throw RpcError.OperationFailed('instance administrator lookup', error);
    }
}

// Null only for a definitive 404. Any other failure throws, so a credential
// gate built on this never reads an outage as "human" or "not a system user".
export async function getUserKind(
    svc: UserFacade,
    userId: string
): Promise<UserKind | null> {
    if (!svc.isConfigured()) {
        if (tenantAuthorityRequired()) {
            throw RpcError.OperationFailed(
                'user kind lookup',
                'Zitadel not configured'
            );
        }
        return {machine: false, userName: ''};
    }
    validateId(userId, 'userId');
    let user: ZitadelV2User | undefined;
    try {
        user = (
            await svc.request<{user?: ZitadelV2User}>(
                'GET',
                `/v2/users/${userId}`
            )
        ).user;
    } catch (err) {
        if (isResourceNotFound(err as RpcCallError)) return null;
        throw RpcError.OperationFailed('user kind lookup', err);
    }
    if (!user) return null;
    return readUserKind(svc, userId, user);
}

async function readUserKind(
    svc: UserFacade,
    userId: string,
    user: ZitadelV2User
): Promise<UserKind> {
    const userName = user.username ?? user.userName ?? '';
    const resourceOwner = user.details?.resourceOwner;
    if (!user.machine) return {machine: false, userName, resourceOwner};
    const md = await svc.getUserMetadata(userId, {required: true});
    return {
        machine: true,
        userName,
        resourceOwner,
        organizationId: md.organizationId,
        serviceUserCredentialBinding: md.serviceUserCredentialBinding
    };
}

export async function getUserAccountStanding(
    svc: UserFacade,
    userId: string
): Promise<UserAccountStanding> {
    if (!svc.isConfigured()) {
        if (tenantAuthorityRequired()) {
            throw RpcError.OperationFailed(
                'user standing lookup',
                'Zitadel not configured'
            );
        }
        return {active: true, kind: {machine: false, userName: ''}};
    }
    validateId(userId, 'userId');
    let user: ZitadelV2User | undefined;
    try {
        user = (
            await svc.request<{user?: ZitadelV2User}>(
                'GET',
                `/v2/users/${userId}`
            )
        ).user;
    } catch (err) {
        if (isResourceNotFound(err as RpcCallError))
            return {active: false, kind: null};
        throw err;
    }
    const active = SIGN_IN_ALLOWED_STATES.has(user?.state ?? '');
    return {
        active,
        kind: active && user ? await readUserKind(svc, userId, user) : null
    };
}

async function listInstanceAdministratorsForUserRole(
    svc: ZitadelHttpContext,
    input: {
        userId: string;
        roleKey: string;
    }
): Promise<AdministratorRecord[]> {
    return listAdministratorsByQuery(svc, {
        pagination: {limit: 1},
        filters: [
            {resource: {instance: true}},
            {inUserIdsFilter: {ids: [input.userId]}},
            {role: {roleKey: input.roleKey}}
        ]
    });
}

async function listAdministratorsByQuery(
    svc: ZitadelHttpContext,
    query: {
        pagination: {limit: number};
        filters?: Array<
            | {
                  resource: {organizationId: string} | {instance: true};
              }
            | {
                  inUserIdsFilter: {ids: string[]};
              }
            | {
                  role: {roleKey: string};
              }
        >;
    }
): Promise<AdministratorRecord[]> {
    if (!svc.isConfigured()) return [];
    const response = await svc.request<{
        administrators?: Array<{
            creationDate?: string;
            user: {
                id: string;
                preferredLoginName?: string;
                organizationId?: string;
            };
            organization?: {id: string; name?: string};
            roles?: string[];
        }>;
    }>(
        'POST',
        '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators',
        query
    );
    return (response.administrators ?? []).map((a) => ({
        userId: a.user.id,
        preferredLoginName: a.user.preferredLoginName,
        organizationId: a.organization?.id,
        organizationName: a.organization?.name,
        roles: a.roles ?? [],
        creationDate: a.creationDate
    }));
}

/** What ZitadelUserClient offers its takers. */
export interface ZitadelUserClientContract
    extends Pick<
        ZitadelUserClient,
        | 'getUserMetadata'
        | 'setUserMetadata'
        | 'listOrganizationFleetAuthorizationsPage'
        | 'purgeOrganizationFleetAuthorizations'
        | 'listOrganizationExportMembersPage'
        | 'listMachineUsers'
        | 'findUserByEmail'
        | 'findUserByUsername'
        | 'findUsersByUsername'
        | 'getUserResourceOwner'
        | 'createHumanUser'
        | 'createMachineUser'
        | 'createPersonalAccessToken'
        | 'revokePersonalAccessToken'
        | 'sendPasswordResetEmail'
        | 'updateHumanProfile'
        | 'updateHumanEmail'
        | 'removeUserMetadata'
        | 'deactivateUser'
        | 'reactivateUser'
        | 'deleteUser'
        | 'hasInstanceAdministratorRole'
    > {}

async function readExportMemberDetails(
    svc: ZitadelHttpContext,
    input: OrganizationExportMembersQuery,
    userId: string
): Promise<Pick<OrganizationExportMember, 'metadata' | 'authorizations'>> {
    const limit = zitadelListPageSize();
    const metadata: Record<string, string> = {};
    let expected: string | undefined;
    for (let offset = 0; ; ) {
        input.signal?.throwIfAborted();
        const response = await svc.request<{
            pagination?: {totalResult?: unknown};
            metadata?: Array<{key: string; value: string}>;
        }>(
            'POST',
            `/v2/users/${userId}/metadata/search`,
            {
                pagination: {limit, offset: String(offset), asc: true}
            },
            {signal: input.signal}
        );
        const total = exportUnsigned(
            response.pagination
                ? (response.pagination.totalResult ?? '0')
                : undefined
        );
        const page = zitadelListPage<{key: string; value: string}>(
            response.metadata,
            'organization_export_metadata'
        );
        if (
            (expected !== undefined && total !== expected) ||
            page.length > limit ||
            BigInt(total) >
                BigInt(tuning.report.maxRows || Number.MAX_SAFE_INTEGER) ||
            BigInt(offset + page.length) > BigInt(total) ||
            (page.length === 0 && BigInt(offset) !== BigInt(total))
        )
            return exportProviderFailure();
        expected = total;
        for (const item of page) {
            if (
                typeof item.key !== 'string' ||
                typeof item.value !== 'string' ||
                Object.hasOwn(metadata, item.key) ||
                Buffer.from(item.value, 'base64').toString('base64') !==
                    item.value
            )
                return exportProviderFailure();
            const decoded = Buffer.from(item.value, 'base64');
            if (!Buffer.from(decoded.toString('utf8')).equals(decoded))
                return exportProviderFailure();
            Object.defineProperty(metadata, item.key, {
                value: decoded.toString('utf8'),
                enumerable: true
            });
        }
        offset += page.length;
        if (BigInt(offset) === BigInt(total)) break;
    }
    const project = await svc.getFleetProject({signal: input.signal});
    const authorizations: ZitadelV2Authorization[] = [];
    const seen = new Set<string>();
    expected = undefined;
    for (let offset = 0; ; ) {
        input.signal?.throwIfAborted();
        const response = await svc.request<{
            pagination?: {totalResult?: unknown};
            authorizations?: ZitadelV2Authorization[];
        }>(
            'POST',
            '/zitadel.authorization.v2.AuthorizationService/ListAuthorizations',
            {
                pagination: {limit, offset: String(offset), asc: true},
                filters: [
                    {projectId: {id: project.projectId}},
                    {inUserIds: {ids: [userId]}}
                ]
            },
            {signal: input.signal}
        );
        const total = exportUnsigned(
            response.pagination
                ? (response.pagination.totalResult ?? '0')
                : undefined
        );
        const page = zitadelListPage<ZitadelV2Authorization>(
            response.authorizations,
            'organization_export_roles'
        );
        if (
            (expected !== undefined && total !== expected) ||
            page.length > limit ||
            BigInt(total) >
                BigInt(tuning.report.maxRows || Number.MAX_SAFE_INTEGER) ||
            BigInt(offset + page.length) > BigInt(total) ||
            (page.length === 0 && BigInt(offset) !== BigInt(total))
        )
            return exportProviderFailure();
        expected = total;
        for (const grant of page) {
            if (
                typeof grant.id !== 'string' ||
                seen.has(grant.id) ||
                grant.user?.id !== userId ||
                grant.project?.id !== project.projectId
            )
                return exportProviderFailure();
            seen.add(grant.id);
            if (authorizationOrganizationId(grant) !== input.organizationId)
                continue;
            authorizations.push({
                id: grant.id,
                project: {
                    id: project.projectId,
                    organizationId: grant.project.organizationId
                },
                organization: {id: input.organizationId},
                user: {id: userId},
                roles: grant.roles?.map((role) => ({key: role.key})) ?? []
            });
        }
        offset += page.length;
        if (BigInt(offset) === BigInt(total)) break;
    }
    const tenantMetadata =
        input.kind === 'human'
            ? metadata
            : Object.fromEntries(
                  Object.entries(metadata).filter(([key]) =>
                      Object.values(METADATA_KEYS).some(
                          (known) => known === key
                      )
                  )
              );
    return {
        metadata: Object.fromEntries(
            Object.entries(tenantMetadata).map(([key, value]) => [
                key,
                isSecretName(key) ||
                ['auth', 'ha1', 'ha1_hex', 'encryption_key_ref'].includes(
                    key.toLowerCase()
                )
                    ? '[REDACTED]'
                    : redactCredentialUrl(
                          stripUrlUserinfo(redactSecretsInText(value))
                      )
            ])
        ),
        authorizations
    };
}

@Injectable()
export class ZitadelUserClient implements ZitadelUserClientContract {
    private readonly logger = getLogger('zitadel');

    async getUserMetadata(
        svc: ZitadelHttpContext,
        userId: string,
        options: {required?: boolean} = {}
    ): Promise<FleetUserMetadata> {
        validateId(userId, 'userId');
        if (options.required)
            return this.requestUserMetadata(svc, userId, true);
        if (!svc.isConfigured()) {
            this.logger.warn(
                'Zitadel not configured, returning empty metadata'
            );
            return {permissions: [], group: ''};
        }

        try {
            return await this.requestUserMetadata(svc, userId);
        } catch (error) {
            this.logger.error('Failed to get user metadata for %s', userId, {
                err: error
            });
            return {permissions: [], group: ''};
        }
    }

    private async requestUserMetadata(
        svc: ZitadelHttpContext,
        userId: string,
        requireBinding = false
    ): Promise<FleetUserMetadata> {
        validateId(userId, 'userId');
        const response = await svc.request<{
            metadata?: Array<{key: string; value: string}>;
        }>('POST', `/v2/users/${userId}/metadata/search`, {});

        const metadata: FleetUserMetadata = {
            permissions: [],
            group: ''
        };

        if (response.metadata) {
            for (const item of response.metadata) {
                const decodedValue = Buffer.from(item.value, 'base64').toString(
                    'utf-8'
                );

                if (item.key === METADATA_KEYS.PERMISSIONS) {
                    try {
                        const parsed = JSON.parse(decodedValue);
                        if (
                            Array.isArray(parsed) &&
                            parsed.every((v) => typeof v === 'string')
                        ) {
                            metadata.permissions = parsed;
                        } else {
                            this.logger.warn(
                                'Invalid permissions metadata shape for user %s',
                                userId
                            );
                        }
                    } catch {
                        this.logger.warn(
                            'Invalid permissions metadata for user %s',
                            userId
                        );
                    }
                } else if (item.key === METADATA_KEYS.GROUP) {
                    metadata.group = decodedValue;
                } else if (item.key === METADATA_KEYS.ORGANIZATION_ID) {
                    metadata.organizationId = decodedValue;
                } else if (
                    item.key === METADATA_KEYS.SERVICE_USER_CREDENTIAL_BINDING
                ) {
                    metadata.serviceUserCredentialBinding =
                        parseServiceUserCredentialBinding(item.value);
                } else if (item.key === METADATA_KEYS.SERVICE_USER_NAME) {
                    metadata.serviceUserName = decodedValue;
                }
            }
        }

        if (requireBinding) {
            const bindingResponse = await svc.request<{
                metadata?: Array<{key: string; value: string}>;
            }>('POST', `/v2/users/${userId}/metadata/search`, {
                filters: [
                    {
                        keyFilter: {
                            key: METADATA_KEYS.SERVICE_USER_CREDENTIAL_BINDING,
                            method: 'TEXT_FILTER_METHOD_EQUALS'
                        }
                    }
                ]
            });
            const bindings = bindingResponse.metadata ?? [];
            if (
                bindings.length > 1 ||
                bindings.some(
                    (entry) =>
                        entry.key !==
                        METADATA_KEYS.SERVICE_USER_CREDENTIAL_BINDING
                )
            )
                throw new Error(
                    'Invalid service user credential binding response'
                );
            if (bindings[0]) {
                metadata.serviceUserCredentialBinding =
                    parseServiceUserCredentialBinding(bindings[0].value);
            } else if (metadata.serviceUserCredentialBinding) {
                throw new Error(
                    'Service user credential binding disappeared during lookup'
                );
            }
        }
        return metadata;
    }

    async setUserMetadata(
        svc: ZitadelHttpContext,
        userId: string,
        metadata: Partial<FleetUserMetadata>
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        const updates: Array<{key: string; value: string}> = [];

        if (metadata.permissions !== undefined) {
            updates.push({
                key: METADATA_KEYS.PERMISSIONS,
                value: Buffer.from(
                    JSON.stringify(metadata.permissions)
                ).toString('base64')
            });
        }

        if (metadata.group !== undefined) {
            updates.push({
                key: METADATA_KEYS.GROUP,
                value: Buffer.from(metadata.group).toString('base64')
            });
        }

        if (metadata.organizationId !== undefined) {
            updates.push({
                key: METADATA_KEYS.ORGANIZATION_ID,
                value: Buffer.from(metadata.organizationId).toString('base64')
            });
        }

        if (metadata.serviceUserName !== undefined) {
            updates.push({
                key: METADATA_KEYS.SERVICE_USER_NAME,
                value: Buffer.from(metadata.serviceUserName).toString('base64')
            });
        }

        if (metadata.serviceUserCredentialBinding !== undefined) {
            updates.push({
                key: METADATA_KEYS.SERVICE_USER_CREDENTIAL_BINDING,
                value: Buffer.from(
                    JSON.stringify(metadata.serviceUserCredentialBinding)
                ).toString('base64')
            });
        }

        await svc.request('POST', `/v2/users/${userId}/metadata`, {
            metadata: updates
        });

        this.logger.info('Updated metadata for user %s', userId);
    }

    async listOrganizationFleetAuthorizationsPage(
        svc: ZitadelHttpContext,
        input: {
            organizationId: string;
            offset: number;
            expectedTotal?: string;
            authorizationId?: string;
            signal?: AbortSignal;
        }
    ): Promise<{
        authorizations: ZitadelV2Authorization[];
        total: string;
        nextOffset: number | null;
    }> {
        validateId(input.organizationId, 'organizationId');
        input.signal?.throwIfAborted();
        if (
            !svc.isConfigured() ||
            !Number.isSafeInteger(input.offset) ||
            input.offset < 0
        )
            return exportProviderFailure();
        const project = await svc.getFleetProject({signal: input.signal});
        const limit = zitadelListPageSize();
        const response = await svc.request<{
            pagination?: {totalResult?: unknown};
            authorizations?: ZitadelV2Authorization[];
        }>(
            'POST',
            '/zitadel.authorization.v2.AuthorizationService/ListAuthorizations',
            {
                pagination: {limit, offset: String(input.offset), asc: true},
                sortingColumn: 'AUTHORIZATION_FIELD_NAME_ID',
                filters: [
                    {projectId: {id: project.projectId}},
                    {organizationId: {id: input.organizationId}},
                    ...(input.authorizationId
                        ? [{authorizationIds: {ids: [input.authorizationId]}}]
                        : [])
                ]
            },
            {signal: input.signal, orgId: input.organizationId}
        );
        const total = exportUnsigned(
            response.pagination
                ? (response.pagination.totalResult ?? '0')
                : undefined
        );
        const page = zitadelListPage<ZitadelV2Authorization>(
            response.authorizations,
            'organization_fleet_authorizations'
        );
        if (
            (input.expectedTotal !== undefined &&
                total !== input.expectedTotal) ||
            BigInt(total) >
                BigInt(tuning.report.maxRows || Number.MAX_SAFE_INTEGER) ||
            page.length > limit ||
            BigInt(input.offset + page.length) > BigInt(total) ||
            (!page.length && BigInt(input.offset) !== BigInt(total))
        )
            return exportProviderFailure();
        const seen = new Set<string>();
        const authorizations = page.map((grant) => {
            const roles = grant.roles ?? [];
            if (
                typeof grant.id !== 'string' ||
                seen.has(grant.id) ||
                grant.project?.id !== project.projectId ||
                grant.organization?.id !== input.organizationId ||
                typeof grant.user?.id !== 'string' ||
                (input.authorizationId && grant.id !== input.authorizationId) ||
                !Array.isArray(roles) ||
                roles.some((role) => typeof role.key !== 'string')
            )
                return exportProviderFailure();
            validateId(grant.id, 'authorizationId');
            validateId(grant.user.id, 'userId');
            seen.add(grant.id);
            return {
                id: grant.id,
                project: {
                    id: project.projectId,
                    organizationId: grant.project.organizationId
                },
                organization: {id: input.organizationId},
                user: {id: grant.user.id},
                roles: roles.map((role) => ({key: role.key}))
            };
        });
        const next = input.offset + page.length;
        return {
            authorizations,
            total,
            nextOffset: BigInt(next) === BigInt(total) ? null : next
        };
    }

    async purgeOrganizationFleetAuthorizations(
        svc: ZitadelHttpContext,
        input: OrganizationAuthorizationPurgeInput
    ): Promise<{deleted: number; verifiedAbsent: true}> {
        await input.assertFence();
        input.signal.throwIfAborted();
        const ids = new Set<string>();
        let offset = 0,
            expectedTotal: string | undefined;
        for (;;) {
            await input.assertFence();
            const page = await this.listOrganizationFleetAuthorizationsPage(
                svc,
                {
                    ...input,
                    offset,
                    expectedTotal
                }
            );
            expectedTotal = page.total;
            for (const grant of page.authorizations) {
                if (ids.has(grant.id)) return exportProviderFailure();
                ids.add(grant.id);
            }
            if (page.nextOffset === null) break;
            offset = page.nextOffset;
        }
        let deleted = 0;
        for (const id of ids) {
            await input.assertFence();
            input.signal.throwIfAborted();
            const current = await this.listOrganizationFleetAuthorizationsPage(
                svc,
                {
                    ...input,
                    offset: 0,
                    authorizationId: id
                }
            );
            if (current.total === '0') continue;
            if (current.total !== '1' || current.authorizations.length !== 1)
                return exportProviderFailure();
            await input.assertFence();
            input.signal.throwIfAborted();
            await svc.request(
                'POST',
                '/zitadel.authorization.v2.AuthorizationService/DeleteAuthorization',
                {id},
                {signal: input.signal, orgId: input.organizationId}
            );
            deleted++;
        }
        await input.assertFence();
        const remaining = await this.listOrganizationFleetAuthorizationsPage(
            svc,
            {
                ...input,
                offset: 0
            }
        );
        if (remaining.total !== '0' || remaining.authorizations.length)
            throw RpcError.OperationFailed(
                'organization_provider_cleanup_incomplete'
            );
        input.signal.throwIfAborted();
        return {deleted, verifiedAbsent: true};
    }

    async listOrganizationExportMembersPage(
        svc: ZitadelHttpContext,
        input: OrganizationExportMembersQuery
    ): Promise<OrganizationExportMembersPage> {
        validateId(input.organizationId, 'organizationId');
        input.signal?.throwIfAborted();
        if (
            !svc.isConfigured() ||
            !Number.isSafeInteger(input.offset) ||
            input.offset < 0 ||
            (input.kind !== 'human' && input.kind !== 'machine')
        ) {
            return exportProviderFailure();
        }
        const limit = zitadelListPageSize();
        const queries: Array<Record<string, unknown>> = [
            {
                typeQuery: {
                    type: input.kind === 'human' ? 'TYPE_HUMAN' : 'TYPE_MACHINE'
                }
            }
        ];
        if (input.kind === 'human') {
            queries.push({
                organizationIdQuery: {organizationId: input.organizationId}
            });
        } else {
            queries.push(...organizationTagQueries(input.organizationId));
        }
        const response = await svc.request<{
            details?: {totalResult?: unknown; processedSequence?: unknown};
            result?: ZitadelV2User[];
        }>(
            'POST',
            '/v2/users',
            {
                query: {limit, offset: String(input.offset), asc: true},
                sortingColumn: 'USER_FIELD_NAME_USER_NAME',
                queries
            },
            {signal: input.signal}
        );
        input.signal?.throwIfAborted();
        if (!response.details) return exportProviderFailure();
        const total = exportUnsigned(response.details.totalResult ?? '0');
        const sequence = exportUnsigned(
            response.details.processedSequence ?? '0'
        );
        if (
            (input.expectedTotal !== undefined &&
                total !== input.expectedTotal) ||
            (input.expectedSequence !== undefined &&
                sequence !== input.expectedSequence) ||
            BigInt(total) > BigInt(Number.MAX_SAFE_INTEGER)
        ) {
            return exportProviderFailure();
        }
        const rows = zitadelListPage<ZitadelV2User>(
            response.result,
            'organization_export_members'
        );
        if (
            rows.length > limit ||
            input.offset + rows.length > Number(total) ||
            (rows.length === 0 && input.offset !== Number(total))
        ) {
            return exportProviderFailure();
        }
        const ids = new Set<string>();
        const members: OrganizationExportMember[] = [];
        for (const row of rows) {
            const userId = row.userId ?? row.id;
            if (typeof userId !== 'string' || ids.has(userId))
                return exportProviderFailure();
            validateId(userId, 'userId');
            ids.add(userId);
            if (input.kind === 'human') {
                if (
                    !row.human ||
                    row.machine ||
                    row.details?.resourceOwner !== input.organizationId
                ) {
                    return exportProviderFailure();
                }
            } else {
                if (!row.machine || row.human) return exportProviderFailure();
                const metadata = await svc.request<{
                    pagination?: {totalResult?: unknown};
                    metadata?: Array<{key: string; value: string}>;
                }>(
                    'POST',
                    `/v2/users/${userId}/metadata/search`,
                    {
                        pagination: {limit: 1, offset: '0', asc: true},
                        filters: [
                            {
                                keyFilter: {
                                    key: METADATA_KEYS.ORGANIZATION_ID,
                                    method: 'TEXT_FILTER_METHOD_EQUALS'
                                }
                            }
                        ]
                    },
                    {signal: input.signal}
                );
                const tag = metadata.metadata?.[0];
                if (
                    exportUnsigned(metadata.pagination?.totalResult) !== '1' ||
                    metadata.metadata?.length !== 1 ||
                    tag?.key !== METADATA_KEYS.ORGANIZATION_ID ||
                    typeof tag.value !== 'string' ||
                    Buffer.from(tag.value, 'base64').toString('base64') !==
                        tag.value ||
                    Buffer.from(tag.value, 'base64').toString('utf8') !==
                        input.organizationId
                ) {
                    return exportProviderFailure();
                }
            }
            const normalized = svc.normalizeUser(row);
            const details = input.includeDetails
                ? await readExportMemberDetails(svc, input, userId)
                : {};
            members.push({
                ...details,
                profile:
                    input.includeDetails && input.kind === 'human'
                        ? {
                              givenName: row.human?.profile?.givenName,
                              familyName: row.human?.profile?.familyName,
                              firstName: row.human?.profile?.firstName,
                              lastName: row.human?.profile?.lastName,
                              displayName: row.human?.profile?.displayName,
                              nickName: row.human?.profile?.nickName,
                              avatarUrl: row.human?.profile?.avatarUrl,
                              preferredLanguage:
                                  row.human?.profile?.preferredLanguage,
                              gender: row.human?.profile?.gender
                          }
                        : undefined,
                phone:
                    input.includeDetails && input.kind === 'human'
                        ? {
                              phone: row.human?.phone?.phone,
                              isVerified: row.human?.phone?.isVerified
                          }
                        : undefined,
                emailVerified: input.includeDetails
                    ? row.human?.email?.isVerified
                    : undefined,
                userId,
                userName: normalized.userName,
                email: input.kind === 'human' ? normalized.email : undefined,
                firstName:
                    input.kind === 'human' ? normalized.firstName : undefined,
                lastName:
                    input.kind === 'human' ? normalized.lastName : undefined,
                displayName: normalized.displayName,
                state: normalized.state,
                description:
                    input.kind === 'machine'
                        ? row.machine?.description
                        : undefined,
                createdAt: row.details?.creationDate,
                updatedAt: row.details?.changeDate,
                sourceSequence: row.details?.sequence,
                organizationId: input.organizationId,
                kind: input.kind
            });
        }
        input.signal?.throwIfAborted();
        const next = input.offset + rows.length;
        return {
            members,
            total,
            sequence,
            scanned: rows.length,
            nextOffset: next === Number(total) ? null : next
        };
    }

    // organizationId filters by metadata tag; omit for instance-wide (provider support).
    async listMachineUsers(
        svc: UserFacade,
        organizationId?: string
    ): Promise<
        Array<{
            userId: string;
            userName: string;
            name: string;
            description?: string;
            organizationId?: string;
        }>
    > {
        if (!svc.isConfigured()) return [];

        const response = await svc.request<{
            result?: ZitadelV2User[];
        }>('POST', '/v2/users', {
            query: {limit: zitadelListPageSize()},
            queries: [
                {typeQuery: {type: 'TYPE_MACHINE'}},
                ...(organizationId
                    ? organizationTagQueries(organizationId)
                    : [])
            ]
        });

        const users = (response.result || []).map((u) => ({
            userId: u.id || u.userId || '',
            userName: u.username || u.userName || '',
            name: u.machine?.name || u.username || u.userName || '',
            description: u.machine?.description
        }));

        // Both list views resolve the same local service name.
        const settled = await runBoundedParallel({
            tasks: users,
            run: (u) => this.requestUserMetadata(svc, u.userId),
            concurrency: MACHINE_USER_METADATA_CONCURRENCY,
            perTaskTimeoutMs: zitadelHttpTimeoutMs(),
            label: 'listMachineUsers metadata',
            // One unreadable user fails the list rather than vanish from it.
            failFast: true
        });
        const enriched = users.map((u, i) => {
            const result = settled[i];
            if (result.status === 'rejected') throw result.reason;
            const md = result.value;
            return {
                ...u,
                userName: md.serviceUserName ?? u.userName,
                organizationId: md.organizationId
            };
        });
        return organizationId
            ? enriched.filter((u) => u.organizationId === organizationId)
            : enriched;
    }

    async findUserByEmail(
        svc: ZitadelHttpContext,
        email: string
    ): Promise<ZitadelUser | null> {
        if (!svc.isConfigured()) {
            return null;
        }

        try {
            const response = await svc.request<{
                result?: ZitadelV2User[];
            }>('POST', '/v2/users', {
                query: {limit: 1},
                queries: [
                    {
                        emailQuery: {
                            emailAddress: email,
                            method: 'TEXT_QUERY_METHOD_EQUALS'
                        }
                    }
                ]
            });

            if (response.result && response.result.length > 0) {
                return svc.normalizeUser(response.result[0]);
            }

            return null;
        } catch (error) {
            this.logger.error('Failed to find user by email %s', email, {
                err: error
            });
            return null;
        }
    }

    async findUserByUsername(
        svc: ZitadelHttpContext,
        username: string
    ): Promise<ZitadelUser | null> {
        if (!svc.isConfigured()) {
            return null;
        }

        try {
            const response = await svc.request<{
                result?: ZitadelV2User[];
            }>('POST', '/v2/users', {
                query: {limit: 1},
                queries: [
                    {
                        userNameQuery: {
                            userName: username,
                            method: 'TEXT_QUERY_METHOD_EQUALS'
                        }
                    }
                ]
            });

            if (response.result && response.result.length > 0) {
                return svc.normalizeUser(response.result[0]);
            }

            return null;
        } catch (error) {
            this.logger.error('Failed to find user by username %s', username, {
                err: error
            });
            return null;
        }
    }

    // Case-insensitive on purpose: more matches only ever keep a picture file. Up to `limit` users whose login name or email is this name, across the instance; [] on failure unless strict.
    async findUsersByUsername(
        svc: ZitadelHttpContext,
        username: string,
        limit: number,
        strict = false
    ): Promise<ZitadelUser[]> {
        if (!svc.isConfigured()) return [];
        try {
            const response = await svc.request<{result?: ZitadelV2User[]}>(
                'POST',
                '/v2/users',
                {
                    query: {limit},
                    // Fleet names a user by the email claim first, the login name otherwise.
                    queries: [
                        {
                            orQuery: {
                                queries: [
                                    {
                                        userNameQuery: {
                                            userName: username,
                                            method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE'
                                        }
                                    },
                                    {
                                        emailQuery: {
                                            emailAddress: username,
                                            method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE'
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                }
            );
            return (response.result ?? []).map((user) =>
                svc.normalizeUser(user)
            );
        } catch (error) {
            this.logger.error('Failed to list users by username %s', username, {
                err: error
            });
            // Erase must tell "nobody has this name" from "could not ask".
            if (strict) throw error;
            return [];
        }
    }

    // Returns the resourceOwner (org id), or null only for a definitive 404.
    // Transient failures rethrow so null never silently means "outage".
    async getUserResourceOwner(
        svc: ZitadelHttpContext,
        userId: string
    ): Promise<string | null> {
        if (!svc.isConfigured()) return null;
        validateId(userId, 'userId');
        try {
            const resp = await svc.request<{
                user?: {details?: {resourceOwner?: string}};
            }>('GET', `/v2/users/${userId}`);
            return resp.user?.details?.resourceOwner ?? null;
        } catch (err) {
            if (isResourceNotFound(err as RpcCallError)) return null;
            this.logger.error('getUserResourceOwner failed for %s', userId, {
                err
            });
            throw err;
        }
    }

    /**
     * Create a human user in Zitadel.
     *
     * tenantId: target Zitadel org. The user's resourceOwner becomes
     * this org id, which is the same value FM reads from the JWT to
     * map a request to a tenant. Pass the sender's organizationId so a
     * tenant admin's new users land in their tenant, not in the shared
     * fleet project org. Single-tenant deploys can pass the fleet
     * project org id (same value as sender.organizationId there).
     */
    async createHumanUser(
        svc: ZitadelHttpContext,
        params: {
            email: string;
            userName: string;
            firstName: string;
            lastName: string;
            displayName?: string;
            password?: string;
            passwordChangeRequired?: boolean;
            tenantId: string;
        }
    ): Promise<{userId: string}> {
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        // If the operator provided a password, they want the user to log in
        // immediately — so mark the email verified. Without this Zitadel
        // blocks first login with a generic 'unknown error'. Password-less
        // creates still go via the email-verification + reset flow.
        const emailField: Record<string, unknown> = {email: params.email};
        if (params.password) {
            emailField.isVerified = true;
        }
        const body: Record<string, unknown> = {
            organizationId: params.tenantId,
            username: params.userName,
            human: {
                profile: {
                    givenName: params.firstName,
                    familyName: params.lastName,
                    displayName:
                        params.displayName ||
                        `${params.firstName} ${params.lastName}`
                },
                email: emailField
            }
        };

        if (params.password) {
            (body.human as Record<string, unknown>).password = {
                password: params.password,
                changeRequired: params.passwordChangeRequired ?? true
            };
        }

        const response = await svc.request<{id: string}>(
            'POST',
            '/v2/users/new',
            body,
            {refusalContext: 'CreateUser'}
        );

        this.logger.info(
            'Created human user %s with ID %s',
            params.userName,
            response.id
        );
        return {userId: response.id};
    }

    async createMachineUser(
        svc: UserFacade,
        params: CreateMachineUserParams
    ): Promise<CreateMachineUserResult> {
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        const localName = params.userName.trim();
        if (
            !localName ||
            Array.from(localName).length > 200 ||
            /[\uD800-\uDFFF]/u.test(localName)
        ) {
            throw RpcError.InvalidParams(
                'userName must contain 1 to 200 valid Unicode characters'
            );
        }
        if (params.organizationId) {
            await this.assertServiceNameAvailable(
                svc,
                params.organizationId,
                localName
            );
        }

        const project = await svc.getFleetProject();
        const machine: Record<string, unknown> = {
            name: params.name,
            accessTokenType: 'ACCESS_TOKEN_TYPE_BEARER'
        };
        // proto: description is optional, but min_len:1 when set — drop if blank.
        const description = params.description?.trim();
        if (description) {
            machine.description = description;
        }
        const response = await svc.request<{id: string}>(
            'POST',
            '/v2/users/new',
            {
                organizationId: project.organizationId,
                username: params.organizationId
                    ? serviceIdentityName(params.organizationId, localName)
                    : params.userName,
                machine
            },
            {refusalContext: 'CreateUser'}
        );

        if (params.organizationId) {
            try {
                await svc.setUserMetadata(response.id, {
                    organizationId: params.organizationId,
                    serviceUserName: localName
                });
            } catch (err) {
                // Un-tagged users are invisible to their tenant admin but
                // visible to provider support — orphan rollback so the half-created
                // user can't be claimed into a foreign tenant later.
                this.logger.error(
                    'Failed to stamp organizationId metadata on machine user %s; rolling back',
                    response.id,
                    {err}
                );
                try {
                    await svc.deleteUser(response.id);
                } catch (cleanupErr) {
                    this.logger.error(
                        'Orphan rollback failed for machine user %s; manual cleanup required',
                        response.id,
                        {err: cleanupErr}
                    );
                }
                throw err;
            }
        }

        this.logger.info(
            'Created machine user %s with ID %s (org=%s)',
            params.userName,
            response.id,
            params.organizationId ?? '<instance>'
        );

        return {
            userId: response.id,
            userName: params.organizationId ? localName : params.userName
        };
    }

    private async assertServiceNameAvailable(
        svc: ZitadelHttpContext,
        tenantId: string,
        localName: string
    ): Promise<void> {
        const limit = zitadelListPageSize();
        const seenIds = new Set<string>();
        for (let offset = 0; ; offset += limit) {
            const response = await svc.request<{result?: ZitadelV2User[]}>(
                'POST',
                '/v2/users',
                {
                    query: {limit, offset},
                    queries: [
                        {typeQuery: {type: 'TYPE_MACHINE'}},
                        {
                            userNameQuery: {
                                userName: localName,
                                method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE'
                            }
                        }
                    ]
                }
            );
            const users = response.result ?? [];
            for (const user of users) {
                const userId = user.id ?? user.userId;
                if (!userId || seenIds.has(userId))
                    throw RpcError.OperationFailed(
                        'read service user identity'
                    );
                seenIds.add(userId);
                const metadata = await this.requestUserMetadata(svc, userId);
                if (
                    metadata.organizationId === tenantId ||
                    user.details?.resourceOwner === tenantId
                ) {
                    throw RpcError.Domain('UserAlreadyExists', {
                        message:
                            'A service user with this username already exists',
                        field: 'userName'
                    });
                }
            }
            if (users.length < limit) return;
        }
    }

    async createPersonalAccessToken(
        svc: ZitadelHttpContext,
        userId: string,
        expirationDate?: Date
    ): Promise<PersonalAccessToken> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        const effectiveExpirationDate =
            expirationDate ?? defaultPatExpirationDate();
        const body = {expirationDate: effectiveExpirationDate.toISOString()};

        const response = await svc.request<{
            tokenId: string;
            token: string;
        }>('POST', `/v2/users/${userId}/pats`, body);

        this.logger.info('Created PAT for user %s', userId);

        return {
            tokenId: response.tokenId,
            token: response.token,
            expirationDate: effectiveExpirationDate.toISOString()
        };
    }

    async revokePersonalAccessToken(
        svc: ZitadelHttpContext,
        userId: string,
        tokenId: string
    ): Promise<void> {
        validateId(userId, 'userId');
        validateId(tokenId, 'tokenId');
        if (!svc.isConfigured()) throw new Error('Zitadel not configured');
        await svc.request('DELETE', `/v2/users/${userId}/pats/${tokenId}`);
        this.logger.info('Revoked PAT %s for user %s', tokenId, userId);
    }

    async sendPasswordResetEmail(
        svc: ZitadelHttpContext,
        userId: string
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request('POST', `/v2/users/${userId}/password_reset`, {
            sendLink: {
                notificationType: 'NOTIFICATION_TYPE_Email'
            }
        });

        this.logger.info('Sent password reset email to user %s', userId);
    }

    async updateHumanProfile(
        svc: ZitadelHttpContext,
        userId: string,
        profile: {firstName: string; lastName: string; displayName?: string}
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request('PATCH', `/v2/users/${userId}`, {
            human: {
                profile: {
                    givenName: profile.firstName,
                    familyName: profile.lastName,
                    displayName:
                        profile.displayName ||
                        `${profile.firstName} ${profile.lastName}`
                }
            }
        });

        this.logger.info('Updated profile for user %s', userId);
    }

    async updateHumanEmail(
        svc: ZitadelHttpContext,
        userId: string,
        email: string,
        isVerified = false
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        // Default = omit verification oneof (v1 parity: no email, stays unverified).
        // isVerified=true sets the verified flag explicitly.
        const emailBody: Record<string, unknown> = {email};
        if (isVerified) {
            emailBody.isVerified = true;
        }

        await svc.request('PATCH', `/v2/users/${userId}`, {
            human: {email: emailBody}
        });

        this.logger.info('Updated email for user %s', userId);
    }

    async removeUserMetadata(
        svc: ZitadelHttpContext,
        userId: string,
        key: string
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!/^[a-zA-Z0-9_.:-]+$/.test(key)) {
            throw new Error('Invalid metadata key format');
        }
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request(
            'DELETE',
            `/v2/users/${userId}/metadata?keys=${encodeURIComponent(key)}`
        );

        this.logger.info('Removed metadata %s for user %s', key, userId);
    }

    async deactivateUser(
        svc: ZitadelHttpContext,
        userId: string
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request('POST', `/v2/users/${userId}/deactivate`, {});

        this.logger.info('Deactivated user %s', userId);
    }

    async reactivateUser(
        svc: ZitadelHttpContext,
        userId: string
    ): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request('POST', `/v2/users/${userId}/reactivate`, {});

        this.logger.info('Reactivated user %s', userId);
    }

    // Hard-delete: irreversible. audit_log keeps the row but loses Zitadel
    // metadata. Caller must scrub FM-side state (PATs, cached user_t).
    async deleteUser(svc: ZitadelHttpContext, userId: string): Promise<void> {
        validateId(userId, 'userId');
        if (!svc.isConfigured()) {
            throw new Error('Zitadel not configured');
        }

        await svc.request('DELETE', `/v2/users/${userId}`);

        this.logger.info('Deleted user %s', userId);
    }

    async hasInstanceAdministratorRole(
        svc: ZitadelHttpContext,
        userId: string,
        roleKey = fmPlatformAdminRole()
    ): Promise<boolean> {
        if (!userId || !roleKey) return false;
        try {
            const admins = await listInstanceAdministratorsForUserRole(svc, {
                userId,
                roleKey
            });
            return admins.some(
                (admin) =>
                    admin.userId === userId && admin.roles.includes(roleKey)
            );
        } catch (error) {
            this.logger.warn(
                'Could not verify Zitadel instance administrator status',
                {
                    err: error
                }
            );
            return false;
        }
    }
}
