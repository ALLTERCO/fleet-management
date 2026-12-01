// Stateless forwarding facade: what devices' assignment and tag components take from identity-access. Every method forwards to the existing function unchanged; nothing is kept here.
import {Injectable} from '@nestjs/common';

import * as authzConfig from '../../application/services/authz/config';
import * as readableResourceAllowlists from '../../application/services/authz/evaluator/readableResourceAllowlists';
import * as subjectScope from '../../application/services/authz/evaluator/subjectScope';
import * as scopeResourceValidator from '../../application/services/authz/resources/ScopeResourceValidator';
import * as tenantGate from '../../application/services/user/tenantGate';
import * as userValidation from '../../application/services/user/validation';
import * as authzAdmin from '../../application/utils/authz/admin';
import * as scopeGuard from '../../application/utils/authz/scopeGuard';

@Injectable()
export class IdentityAccessAssignmentsFacade {
    /** The text of the error a scope that names no explicit target gets. */
    public get scopeNotExplicitMessage(): string {
        return scopeGuard.SCOPE_NOT_EXPLICIT_MESSAGE;
    }

    /** Forwards to loadAuthzConfig. */
    public loadAuthzConfig(
        ...args: Parameters<typeof authzConfig.loadAuthzConfig>
    ): ReturnType<typeof authzConfig.loadAuthzConfig> {
        return authzConfig.loadAuthzConfig(...args);
    }

    /** Forwards to assertScopeRefsBelongToOrg. */
    public assertScopeRefsBelongToOrg(
        ...args: Parameters<
            typeof scopeResourceValidator.assertScopeRefsBelongToOrg
        >
    ): ReturnType<typeof scopeResourceValidator.assertScopeRefsBelongToOrg> {
        return scopeResourceValidator.assertScopeRefsBelongToOrg(...args);
    }

    /** Forwards to assertTargetInTenant. */
    public assertTargetInTenant(
        ...args: Parameters<typeof tenantGate.assertTargetInTenant>
    ): ReturnType<typeof tenantGate.assertTargetInTenant> {
        return tenantGate.assertTargetInTenant(...args);
    }

    /** Forwards to ensureZitadelManagement. */
    public ensureZitadelManagement(
        ...args: Parameters<typeof userValidation.ensureZitadelManagement>
    ): ReturnType<typeof userValidation.ensureZitadelManagement> {
        return userValidation.ensureZitadelManagement(...args);
    }

    /** Forwards to createAssignmentGrant. */
    public createAssignmentGrant(
        ...args: Parameters<typeof authzAdmin.createAssignmentGrant>
    ): ReturnType<typeof authzAdmin.createAssignmentGrant> {
        return authzAdmin.createAssignmentGrant(...args);
    }

    /** Forwards to deleteAssignmentGrant. */
    public deleteAssignmentGrant(
        ...args: Parameters<typeof authzAdmin.deleteAssignmentGrant>
    ): ReturnType<typeof authzAdmin.deleteAssignmentGrant> {
        return authzAdmin.deleteAssignmentGrant(...args);
    }

    /** Forwards to isExplicitScope. */
    public isExplicitScope(
        ...args: Parameters<typeof scopeGuard.isExplicitScope>
    ): ReturnType<typeof scopeGuard.isExplicitScope> {
        return scopeGuard.isExplicitScope(...args);
    }

    /** Forwards to readableResourceAllowlistsAsync. */
    public readableResourceAllowlistsAsync(
        ...args: Parameters<
            typeof readableResourceAllowlists.readableResourceAllowlistsAsync
        >
    ): ReturnType<
        typeof readableResourceAllowlists.readableResourceAllowlistsAsync
    > {
        return readableResourceAllowlists.readableResourceAllowlistsAsync(
            ...args
        );
    }

    /** Forwards to mergeSubjects. */
    public mergeSubjects(
        ...args: Parameters<typeof subjectScope.mergeSubjects>
    ): ReturnType<typeof subjectScope.mergeSubjects> {
        return subjectScope.mergeSubjects(...args);
    }

    /** Forwards to requireSubjectsReadable. */
    public requireSubjectsReadable(
        ...args: Parameters<typeof subjectScope.requireSubjectsReadable>
    ): ReturnType<typeof subjectScope.requireSubjectsReadable> {
        return subjectScope.requireSubjectsReadable(...args);
    }
}
