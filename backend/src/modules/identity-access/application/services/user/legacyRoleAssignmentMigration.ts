// Records each login role still in effect as an assignment, so rights stay the
// same when Fleet stops reading the role (rights-from-fleet-assignments-only).

import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    AUTHZ_SYSTEM_PERSONA_KEYS,
    type AuthzSystemPersonaKey
} from '../../../../../types/api/authzCatalog';

import type {NormalizedAssignmentGrantMetadata} from '../authz/admin/AssignmentGrantMetadataValidator';

export type LegacyRoleMigrationMode = 'dry-run' | 'apply';

export interface LoginRoleHolder {
    userId: string;
    userName: string;
    roleKeys: string[];
}

export interface PlannedRoleAssignment {
    tenantId: string;
    userId: string;
    userName: string;
    personaKey: AuthzSystemPersonaKey;
    personaId: string;
    reason: string | null;
}

// A grant the assignment writer would refuse; listed for the owner, never written.
export interface RefusedRoleAssignment
    extends Omit<PlannedRoleAssignment, 'reason'> {
    reason: string;
}

export interface LegacyRoleMigrationDeps {
    listTenantIds(): Promise<string[]>;
    // Users holding a Fleet project role in the tenant.
    listRoleHolders(tenantId: string): Promise<LoginRoleHolder[]>;
    listSystemPersonaIdsByKey(): Promise<Map<string, string>>;
    // The resolver's rule: live user or group assignments that are not Deny-only.
    loginRolesReplaced(tenantId: string, userId: string): Promise<boolean>;
    // Instance administrators and unknown users; throws when it cannot tell.
    excludeSubject(userId: string): Promise<boolean>;
    // The writer's grant checks; an RpcError means the writer would refuse it.
    grantMetadata(
        planned: Omit<PlannedRoleAssignment, 'reason'>
    ): Promise<NormalizedAssignmentGrantMetadata>;
    // All of one user's grants in one transaction; returns how many were new.
    // A partial write would let today's resolver drop the roles not yet written.
    recordSubjectRoles(grants: PlannedRoleAssignment[]): Promise<number>;
    invalidateTenant(tenantId: string): Promise<void>;
    // Login roles are recorded once, as of the switch; a role granted later is
    // never turned into a right.
    tenantAlreadyRecorded(tenantId: string): Promise<boolean>;
    markTenantRecorded(tenantId: string): Promise<void>;
}

export interface LegacyRoleMigrationOptions {
    mode: LegacyRoleMigrationMode;
    tenantIds?: string[];
}

export interface LegacyRoleMigrationReport {
    mode: LegacyRoleMigrationMode;
    tenantIds: string[];
    subjectsScanned: number;
    loginRolesReplaced: number;
    subjectsWithoutBuiltInRole: number;
    subjectsExcluded: number;
    planned: PlannedRoleAssignment[];
    refused: RefusedRoleAssignment[];
    created: number;
    alreadyPresent: number;
    unmatchedRoleKeys: string[];
    tenantsAlreadyRecorded: string[];
}

type TenantPlan = Omit<
    LegacyRoleMigrationReport,
    | 'mode'
    | 'tenantIds'
    | 'planned'
    | 'created'
    | 'alreadyPresent'
    | 'tenantsAlreadyRecorded'
> & {bySubject: PlannedRoleAssignment[][]};

// Priority order, highest first, and drops role keys that are not personas.
function builtInPersonaKeys(
    roleKeys: readonly string[]
): AuthzSystemPersonaKey[] {
    return AUTHZ_SYSTEM_PERSONA_KEYS.filter((key) => roleKeys.includes(key));
}

export async function migrateLegacyRoleAssignments(
    deps: LegacyRoleMigrationDeps,
    options: LegacyRoleMigrationOptions
): Promise<LegacyRoleMigrationReport> {
    const tenantIds =
        options.tenantIds && options.tenantIds.length > 0
            ? options.tenantIds
            : await deps.listTenantIds();
    const personaIdByKey = await deps.listSystemPersonaIdsByKey();
    const report: LegacyRoleMigrationReport = {
        mode: options.mode,
        tenantIds,
        subjectsScanned: 0,
        loginRolesReplaced: 0,
        subjectsWithoutBuiltInRole: 0,
        subjectsExcluded: 0,
        planned: [],
        refused: [],
        created: 0,
        alreadyPresent: 0,
        unmatchedRoleKeys: [],
        tenantsAlreadyRecorded: []
    };

    for (const tenantId of tenantIds) {
        if (await deps.tenantAlreadyRecorded(tenantId)) {
            report.tenantsAlreadyRecorded.push(tenantId);
            continue;
        }
        const plan = await planTenant(deps, tenantId, personaIdByKey);
        addTenantPlan(report, plan);
        if (options.mode === 'dry-run') continue;
        const written = await applyTenantPlan(deps, plan.bySubject);
        report.created += written.created;
        report.alreadyPresent += written.alreadyPresent;
        if (written.created > 0) await deps.invalidateTenant(tenantId);
        await deps.markTenantRecorded(tenantId);
    }
    return report;
}

function addTenantPlan(
    report: LegacyRoleMigrationReport,
    plan: TenantPlan
): void {
    report.subjectsScanned += plan.subjectsScanned;
    report.loginRolesReplaced += plan.loginRolesReplaced;
    report.subjectsWithoutBuiltInRole += plan.subjectsWithoutBuiltInRole;
    report.subjectsExcluded += plan.subjectsExcluded;
    report.planned.push(...plan.bySubject.flat());
    report.refused.push(...plan.refused);
    for (const key of plan.unmatchedRoleKeys) {
        if (!report.unmatchedRoleKeys.includes(key)) {
            report.unmatchedRoleKeys.push(key);
        }
    }
}

async function planTenant(
    deps: LegacyRoleMigrationDeps,
    tenantId: string,
    personaIdByKey: Map<string, string>
): Promise<TenantPlan> {
    const plan: TenantPlan = {
        subjectsScanned: 0,
        loginRolesReplaced: 0,
        subjectsWithoutBuiltInRole: 0,
        subjectsExcluded: 0,
        bySubject: [],
        refused: [],
        unmatchedRoleKeys: []
    };
    const subjects = await deps.listRoleHolders(tenantId);
    plan.subjectsScanned = subjects.length;
    for (const subject of subjects) {
        await planSubject(deps, {tenantId, subject, personaIdByKey}, plan);
    }
    return plan;
}

async function planSubject(
    deps: LegacyRoleMigrationDeps,
    input: {
        tenantId: string;
        subject: LoginRoleHolder;
        personaIdByKey: Map<string, string>;
    },
    plan: TenantPlan
): Promise<void> {
    const {tenantId, subject} = input;
    // Writing a role the resolver no longer applies would widen rights.
    if (await deps.loginRolesReplaced(tenantId, subject.userId)) {
        plan.loginRolesReplaced++;
        return;
    }
    const personaKeys = builtInPersonaKeys(subject.roleKeys);
    if (personaKeys.length === 0) {
        plan.subjectsWithoutBuiltInRole++;
        return;
    }
    if (await deps.excludeSubject(subject.userId)) {
        plan.subjectsExcluded++;
        return;
    }
    const planned: PlannedRoleAssignment[] = [];
    const refused: RefusedRoleAssignment[] = [];
    for (const personaKey of personaKeys) {
        const personaId = input.personaIdByKey.get(personaKey);
        if (!personaId) {
            if (!plan.unmatchedRoleKeys.includes(personaKey)) {
                plan.unmatchedRoleKeys.push(personaKey);
            }
            continue;
        }
        const grant = {
            tenantId,
            userId: subject.userId,
            userName: subject.userName,
            personaKey,
            personaId
        };
        const checked = await checkGrant(deps, grant);
        if ('refused' in checked) refused.push(checked.refused);
        else planned.push(checked.planned);
    }
    // All or none: one refused role keeps every login role in effect as today.
    if (refused.length > 0) {
        plan.refused.push(...refused);
        return;
    }
    if (planned.length === 0) return;
    plan.bySubject.push(planned);
}

async function checkGrant(
    deps: LegacyRoleMigrationDeps,
    grant: Omit<PlannedRoleAssignment, 'reason'>
): Promise<
    {planned: PlannedRoleAssignment} | {refused: RefusedRoleAssignment}
> {
    try {
        const metadata = await deps.grantMetadata(grant);
        return {planned: {...grant, reason: metadata.reason}};
    } catch (error) {
        if (!(error instanceof RpcError)) throw error;
        return {refused: {...grant, reason: error.message}};
    }
}

async function applyTenantPlan(
    deps: LegacyRoleMigrationDeps,
    bySubject: PlannedRoleAssignment[][]
): Promise<{created: number; alreadyPresent: number}> {
    let created = 0;
    let alreadyPresent = 0;
    for (const grants of bySubject) {
        const written = await deps.recordSubjectRoles(grants);
        created += written;
        alreadyPresent += grants.length - written;
    }
    return {created, alreadyPresent};
}
