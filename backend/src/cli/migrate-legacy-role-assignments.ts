// Operational entrypoint: node dist/cli/migrate-legacy-role-assignments.js

import '../polyfills';
import 'dotenv/config';

import {NestFactory} from '@nestjs/core';

import {
    type NormalizedAssignmentGrantMetadata,
    normalizeAssignmentGrantMetadata
} from '../modules/identity-access/application/services/authz/admin/AssignmentGrantMetadataValidator';
import {assertPersonaScopeCompatible} from '../modules/identity-access/application/services/authz/admin/PersonaScopeCompatibilityValidator';
import {AuthzAuditWriter} from '../modules/identity-access/application/services/authz/audit/AuthzAuditWriter';
import {PostgresResolverDb} from '../modules/identity-access/application/services/authz/db';
import {AuthzInvalidation} from '../modules/identity-access/application/services/authz/invalidation';
import {OrganizationCacheVersions} from '../modules/identity-access/application/services/authz/organizationCacheVersions';
import {userAssignmentsReplaceLoginRoles} from '../modules/identity-access/application/services/authz/resolver';
import {
    AuthzRuntimeService,
    initAuthzRuntime,
    invalidateAuthzTenantCache,
    invalidateAuthzTenantStrict,
    tryGetAuthzRuntime
} from '../modules/identity-access/application/services/authz/runtime';
import {AuthzRuntimeHandle} from '../modules/identity-access/application/services/authz/runtimeHandle';
import {setAuthzAuditWriter} from '../modules/identity-access/application/services/ports/authzAuditWriter.slot';
import {setAuthzInvalidation} from '../modules/identity-access/application/services/ports/authzInvalidation.slot';
import {setAuthzRuntimeService} from '../modules/identity-access/application/services/ports/authzRuntimeService.slot';
import {setOrganizationCacheVersions} from '../modules/identity-access/application/services/ports/organizationCacheVersions.slot';
import {setAuthzRuntimeHandle} from '../modules/identity-access/application/services/ports/runtimeHandle.slot';
import {setZitadelService} from '../modules/identity-access/application/services/ports/zitadel.slot';
import {
    type LegacyRoleMigrationDeps,
    type LegacyRoleMigrationReport,
    migrateLegacyRoleAssignments,
    type PlannedRoleAssignment
} from '../modules/identity-access/application/services/user/legacyRoleAssignmentMigration';
import {userIsServiceUser} from '../modules/identity-access/application/services/user/subjectPrincipal';
import {ZitadelBrandingClient} from '../modules/identity-access/application/services/zitadel/zitadelBrandingClient';
import {ZitadelErrorReferences} from '../modules/identity-access/application/services/zitadel/zitadelErrorMap';
import {ZitadelSessionClient} from '../modules/identity-access/application/services/zitadel/zitadelSessionClient';
import {ZitadelUserClient} from '../modules/identity-access/application/services/zitadel/zitadelUserClient';
import {LOGIN_ROLE_MIRROR_CREATED_BY} from '../modules/identity-access/application/utils/authn/serviceUsernames';
import {
    readyZitadelService,
    ZitadelService
} from '../modules/identity-access/application/utils/zitadel';
import {
    ensureOrganizationProfile,
    OrganizationModel
} from '../modules/organization/application/services/organizationModel';
import {setOrganizationModel} from '../modules/organization/application/services/ports/organizationModel.slot';
import {configRc} from '../platform/config';
import * as store from '../platform/database/PostgresProvider';
import {PostgresRuntime} from '../platform/database/services/databasePostgresRuntime.service';
import {StoredProcedureBridgeFactory} from '../platform/database/services/databasePostgresStoredProcedureBridge.service';
import {DatabaseRuntimePrivileges} from '../platform/database/services/databaseRuntimePrivileges.service';
import {DatabaseToolsSlot} from '../platform/database/services/ports/databaseTools.slot';
import {setPostgresRuntime} from '../platform/database/services/ports/postgresRuntime.slot';

const GRANT_REASON = 'login role recorded as an assignment';
const FIRST_ADMIN_REASON = 'first admin of the install';
// Durable per-tenant marker: authz audit rows are never pruned.
const TENANT_RECORDED_ACTION = 'migration.login_roles_recorded';
const GRANT_SCOPE = {all: true} as const;

// The checks the assignment writer runs that do not need a signed-in grantor.
export function migrationGrantMetadata(
    planned: Pick<PlannedRoleAssignment, 'personaKey'>,
    subjectIsServiceUser: boolean
): NormalizedAssignmentGrantMetadata {
    assertPersonaScopeCompatible({
        personaKey: planned.personaKey,
        scope: GRANT_SCOPE
    });
    return normalizeAssignmentGrantMetadata({
        metadata: {reason: GRANT_REASON},
        personaKey: planned.personaKey,
        scope: GRANT_SCOPE,
        subjectType: 'user',
        subjectIsServiceUser
    });
}

export interface MigrationCliOptions {
    commit: boolean;
    output: 'text' | 'json';
    tenantIds?: string[];
    firstAdminUserIds?: string[];
}

const FLAGS = ['--commit'];
const VALUE_OPTIONS = ['--output=', '--tenant-id=', '--first-admin='];

// An unknown option fails: a dropped flag must not turn into a wider run.
export function parseMigrationCliArgs(
    argv: readonly string[]
): MigrationCliOptions {
    for (const arg of argv) {
        const known =
            FLAGS.includes(arg) ||
            VALUE_OPTIONS.some((prefix) => arg.startsWith(prefix));
        if (!known) throw new Error(`unknown option: ${arg}`);
    }
    const tenantId = optionValue(argv, '--tenant-id=');
    // Comma-separated: every first admin is written together, or none is.
    const firstAdmins = optionValue(argv, '--first-admin=')
        ?.split(',')
        .filter(Boolean);
    if (firstAdmins && !tenantId) {
        throw new Error('--first-admin needs --tenant-id');
    }
    return {
        commit: argv.includes('--commit'),
        output: optionValue(argv, '--output=') === 'json' ? 'json' : 'text',
        ...(tenantId ? {tenantIds: [tenantId]} : {}),
        ...(firstAdmins?.length ? {firstAdminUserIds: firstAdmins} : {})
    };
}

function optionValue(
    argv: readonly string[],
    prefix: string
): string | undefined {
    const arg = argv.find((candidate) => candidate.startsWith(prefix));
    return arg?.slice(prefix.length) || undefined;
}

// Never written: instance administrators (platform admin, root, Fleet's own
// runtime account) and users Zitadel no longer knows. Throws when unsure.
export async function isBackfillExcluded(userId: string): Promise<boolean> {
    const kind = await readyZitadelService().getUserKind(userId);
    if (!kind) return true;
    return readyZitadelService().userHoldsInstanceAdministratorRole(userId);
}

export function migrationCliDeps(
    resolverDb: Parameters<
        typeof userAssignmentsReplaceLoginRoles
    >[0] = new PostgresResolverDb()
): LegacyRoleMigrationDeps {
    return {
        async listTenantIds() {
            const rows = await store.queryRows<{id: string}>(
                'SELECT id FROM organization.profile ORDER BY id'
            );
            return rows.map((row) => row.id);
        },

        listRoleHolders(tenantId) {
            return readyZitadelService().listProjectRoleHolders(tenantId);
        },

        async listSystemPersonaIdsByKey() {
            const rows = await store.queryRows<{id: string; key: string}>(
                `SELECT id::text, key
                   FROM organization.personas
                  WHERE is_system_managed = true
                    AND tenant_id IS NULL`
            );
            return new Map(rows.map((row) => [row.key, row.id]));
        },

        loginRolesReplaced(tenantId, userId) {
            return userAssignmentsReplaceLoginRoles(
                resolverDb,
                userId,
                tenantId
            );
        },

        excludeSubject: isBackfillExcluded,

        // The writer's own service-user test, so the expiry rule matches it.
        async grantMetadata(grant) {
            return migrationGrantMetadata(
                grant,
                await userIsServiceUser(grant.userId)
            );
        },

        recordSubjectRoles(grants) {
            // One transaction per user: the lock stops a parallel run, and a
            // failure leaves none of the user's roles half recorded.
            return store.withQueryTransaction(async (tx) => {
                const [first] = grants;
                await tx.query(
                    'SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2::text))',
                    [first.tenantId, first.userId]
                );
                let created = 0;
                for (const planned of grants) {
                    if (await insertRoleAssignment(tx, planned)) created++;
                }
                return created;
            });
        },

        invalidateTenant(tenantId) {
            return invalidateAuthzTenantStrict(tenantId);
        },

        async tenantAlreadyRecorded(tenantId) {
            const rows = await store.queryRows<{found: boolean}>(
                `SELECT EXISTS (
                     SELECT 1 FROM organization.authz_audit
                      WHERE tenant_id = $1 AND action = $2
                 ) AS found`,
                [tenantId, TENANT_RECORDED_ACTION]
            );
            return rows[0]?.found === true;
        },

        async markTenantRecorded(tenantId) {
            await store.queryRows(
                `INSERT INTO organization.authz_audit
                     (tenant_id, actor_id, action, target_type, target_id, payload)
                 VALUES ($1::varchar, $2::text, $3::text, 'organization', $1::text, '{}'::jsonb)`,
                [tenantId, LOGIN_ROLE_MIRROR_CREATED_BY, TENANT_RECORDED_ACTION]
            );
        }
    };
}

export type FirstAdminOutcome =
    | 'written'
    | 'tenant-has-admin'
    | 'user-holds-admin';

// The install's break-glass: a permanent admin for this person only while the
// tenant has none, so a later run never undoes an owner's removal. It reads no
// Zitadel role.
export async function recordFirstAdmin(
    tenantId: string,
    userIds: readonly string[]
): Promise<FirstAdminOutcome> {
    return store.withQueryTransaction(async (tx) => {
        await tx.query('SELECT organization.fn_tenant_admins_lock($1)', [
            tenantId
        ]);
        const [held] = await tx.query<{held: boolean}>(
            'SELECT organization.fn_tenant_has_live_admin($1) AS held',
            [tenantId]
        );
        if (held?.held) return 'tenant-has-admin';
        const [persona] = await tx.query<{id: string}>(
            `SELECT id::text FROM organization.personas
              WHERE key = 'admin' AND is_system_managed AND tenant_id IS NULL`
        );
        if (!persona) throw new Error('system persona admin is missing');
        let written = false;
        for (const userId of userIds) {
            const inserted = await insertRoleAssignment(tx, {
                tenantId,
                userId,
                userName: userId,
                personaKey: 'admin',
                personaId: persona.id,
                reason: FIRST_ADMIN_REASON
            });
            written ||= inserted;
        }
        return written ? 'written' : 'user-holds-admin';
    });
}

export async function runFirstAdmin(
    tenantId: string,
    userIds: readonly string[],
    commit: boolean
): Promise<number> {
    // A service user's admin needs an expiry; break-glass access must not lapse.
    for (const userId of userIds) {
        const kind = await readyZitadelService().getUserKind(userId);
        if (
            !kind ||
            kind.machine ||
            kind.resourceOwner !== tenantId ||
            (await isBackfillExcluded(userId))
        ) {
            console.error(
                `ERROR: ${userId} is not a person of this organization; nothing written`
            );
            return 1;
        }
    }
    if (!commit) {
        console.log(
            `Dry run: would make ${userIds.join(', ')} the first admins of ${tenantId}`
        );
        return 0;
    }
    const outcome = await recordFirstAdmin(tenantId, userIds);
    if (outcome === 'written') await invalidateAuthzTenantStrict(tenantId);
    console.log(`First admin of ${tenantId}: ${outcome}`);
    return 0;
}

async function insertRoleAssignment(
    tx: store.QueryTxClient,
    planned: PlannedRoleAssignment
): Promise<boolean> {
    const rows = await tx.query<{id: string}>(
        `INSERT INTO organization.assignments
             (tenant_id, subject_type, subject_id, persona_id, scope, created_by, reason)
         SELECT $1::varchar, 'user', $2::text, $3::uuid, $4::jsonb, $5::text, $6::text
         WHERE NOT EXISTS (
             SELECT 1
               FROM organization.assignments
              WHERE tenant_id = $1::varchar
                AND subject_type = 'user'
                AND subject_id = $2::text
                AND persona_id = $3::uuid
                AND (expires_at IS NULL OR expires_at > now())
         )
         RETURNING id::text`,
        [
            planned.tenantId,
            planned.userId,
            planned.personaId,
            JSON.stringify(GRANT_SCOPE),
            LOGIN_ROLE_MIRROR_CREATED_BY,
            planned.reason
        ]
    );
    if (rows.length === 0) return false;
    await tx.query(
        `INSERT INTO organization.authz_audit
             (tenant_id, actor_id, action, target_type, target_id, payload)
         VALUES ($1::varchar, $2::text, 'migration.built_in_role_assigned', 'assignment', $3::text, $4::jsonb)`,
        [
            planned.tenantId,
            LOGIN_ROLE_MIRROR_CREATED_BY,
            rows[0].id,
            JSON.stringify({
                userId: planned.userId,
                userName: planned.userName,
                personaKey: planned.personaKey,
                scope: GRANT_SCOPE,
                reason: planned.reason
            })
        ]
    );
    return true;
}

export function formatMigrationReport(
    report: LegacyRoleMigrationReport
): string {
    const lines = [
        '='.repeat(60),
        'login roles -> FM assignments',
        '='.repeat(60),
        `Mode:              ${report.mode}`,
        `Tenants:           ${report.tenantIds.length}`,
        `Role holders:      ${report.subjectsScanned}`,
        `Already replaced:  ${report.loginRolesReplaced}`,
        `No persona role:   ${report.subjectsWithoutBuiltInRole}`,
        `Never written:     ${report.subjectsExcluded}`,
        `Roles to write:    ${report.planned.length}`,
        `Refused:           ${report.refused.length}`,
        `Already recorded:  ${report.tenantsAlreadyRecorded.length} tenant(s)`
    ];
    if (report.mode === 'apply') {
        lines.push(`Created:           ${report.created}`);
        lines.push(`Already present:   ${report.alreadyPresent}`);
    }
    for (const grant of report.planned) {
        lines.push(
            `  write   ${grant.tenantId}  ${grant.userName} (${grant.userId})  ${grant.personaKey}`
        );
    }
    for (const grant of report.refused) {
        lines.push(
            `  REFUSED ${grant.tenantId}  ${grant.userName} (${grant.userId})  ${grant.personaKey}: ${grant.reason}`
        );
    }
    for (const key of report.unmatchedRoleKeys) {
        lines.push(`WARNING no system persona row for role "${key}"`);
    }
    return lines.join('\n');
}

export async function runMigrationCli(
    argv: readonly string[]
): Promise<number> {
    let options: MigrationCliOptions;
    try {
        options = parseMigrationCliArgs(argv);
    } catch (error) {
        console.error(`ERROR: ${(error as Error).message}`);
        return 2;
    }
    if (!readyZitadelService().isAvailable()) {
        console.error('ERROR: Zitadel not configured (.fleet-managerrc)');
        return 2;
    }
    if (!readyZitadelService().isManagementApiAvailable()) {
        console.error('ERROR: Zitadel Management API not available');
        return 2;
    }
    await store.initDatabase(configRc.internalStorage);
    // The runtime carries the Redis invalidation a write has to publish.
    if (options.commit) {
        await initAuthzRuntime();
        if (!tryGetAuthzRuntime()) {
            console.error(
                'ERROR: authz runtime did not start; nothing written'
            );
            return 2;
        }
        // A fresh install has no profile row until someone signs in.
        for (const tenantId of options.tenantIds ?? []) {
            await ensureOrganizationProfile(tenantId);
        }
    }
    const [tenantId] = options.tenantIds ?? [];
    if (options.firstAdminUserIds && tenantId) {
        return runFirstAdmin(
            tenantId,
            options.firstAdminUserIds,
            options.commit
        );
    }

    const report = await migrateLegacyRoleAssignments(migrationCliDeps(), {
        mode: options.commit ? 'apply' : 'dry-run',
        tenantIds: options.tenantIds
    });

    console.log(
        options.output === 'json'
            ? JSON.stringify(report, null, 2)
            : formatMigrationReport(report)
    );
    return 0;
}

class MigrationCliModule {}

// Hands the built providers to the slots the plain helpers read; a write's invalidation bumps the org access version first.
export function fillMigrationCliSlots(context: {
    get<T>(token: new (...args: never[]) => T): T;
}): void {
    setZitadelService(context.get(ZitadelService));
    setAuthzAuditWriter(context.get(AuthzAuditWriter));
    setAuthzRuntimeHandle(context.get(AuthzRuntimeHandle));
    setAuthzRuntimeService(context.get(AuthzRuntimeService));
    setOrganizationCacheVersions(context.get(OrganizationCacheVersions));
    setOrganizationModel(context.get(OrganizationModel));
    setPostgresRuntime(context.get(PostgresRuntime));
    DatabaseToolsSlot.setTools({
        bridges: context.get(StoredProcedureBridgeFactory),
        privileges: context.get(DatabaseRuntimePrivileges)
    });
    const invalidation = context.get(AuthzInvalidation);
    setAuthzInvalidation(invalidation);
    invalidation.registerAuthzTenantCacheInvalidator(
        invalidateAuthzTenantCache
    );
}

if (typeof require !== 'undefined' && require.main === module) {
    // Builds the Zitadel service and the authz runtime handle the way the app does, then hands them (and the database runtime) to the slots the plain helpers read.
    NestFactory.createApplicationContext(
        {
            module: MigrationCliModule,
            providers: [
                ZitadelErrorReferences,
                ZitadelBrandingClient,
                ZitadelSessionClient,
                ZitadelUserClient,
                ZitadelService,
                AuthzAuditWriter,
                AuthzRuntimeHandle,
                AuthzInvalidation,
                AuthzRuntimeService,
                OrganizationCacheVersions,
                OrganizationModel,
                PostgresRuntime,
                StoredProcedureBridgeFactory,
                DatabaseRuntimePrivileges
            ]
        },
        {logger: ['error', 'warn']}
    )
        .then((context) => {
            fillMigrationCliSlots(context);
            return runMigrationCli(process.argv.slice(2));
        })
        .then((code) => process.exit(code))
        .catch((error) => {
            console.error('Fatal:', error);
            process.exit(2);
        });
}
