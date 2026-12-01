// Stateless forwarding facade: component permission checks and authorization helpers other modules call. Every method forwards to the existing function unchanged.
import {Injectable} from '@nestjs/common';

import * as readable from '../../application/services/authz/evaluator/readableResourceAllowlists';
import * as subjectScope from '../../application/services/authz/evaluator/subjectScope';
import * as authzPermissions from '../../application/services/component/authzPermissions';
import * as entityPermissions from '../../application/services/component/entityPermissions';

@Injectable()
export class IdentityAccessPermissionsFacade {
    /** Forwards to canManageAuthz. */
    public canManageAuthz(
        ...args: Parameters<typeof authzPermissions.canManageAuthz>
    ): ReturnType<typeof authzPermissions.canManageAuthz> {
        return authzPermissions.canManageAuthz(...args);
    }

    /** Forwards to canReadPolicies. */
    public canReadPolicies(
        ...args: Parameters<typeof authzPermissions.canReadPolicies>
    ): ReturnType<typeof authzPermissions.canReadPolicies> {
        return authzPermissions.canReadPolicies(...args);
    }

    /** Forwards to canManageThisNodeRed. */
    public canManageThisNodeRed(
        ...args: Parameters<typeof authzPermissions.canManageThisNodeRed>
    ): ReturnType<typeof authzPermissions.canManageThisNodeRed> {
        return authzPermissions.canManageThisNodeRed(...args);
    }

    /** Forwards to canAuthorDeviceScopedAutomation. */
    public canAuthorDeviceScopedAutomation(
        ...args: Parameters<
            typeof authzPermissions.canAuthorDeviceScopedAutomation
        >
    ): ReturnType<typeof authzPermissions.canAuthorDeviceScopedAutomation> {
        return authzPermissions.canAuthorDeviceScopedAutomation(...args);
    }

    /** Forwards to canReadOrganizationSettings. */
    public canReadOrganizationSettings(
        ...args: Parameters<typeof authzPermissions.canReadOrganizationSettings>
    ): ReturnType<typeof authzPermissions.canReadOrganizationSettings> {
        return authzPermissions.canReadOrganizationSettings(...args);
    }

    /** Forwards to canReadDeviceFieldAsync. */
    public canReadDeviceFieldAsync(
        ...args: Parameters<typeof entityPermissions.canReadDeviceFieldAsync>
    ): ReturnType<typeof entityPermissions.canReadDeviceFieldAsync> {
        return entityPermissions.canReadDeviceFieldAsync(...args);
    }

    /** Forwards to requireSubjectsReadable. */
    public requireSubjectsReadable(
        ...args: Parameters<typeof subjectScope.requireSubjectsReadable>
    ): ReturnType<typeof subjectScope.requireSubjectsReadable> {
        return subjectScope.requireSubjectsReadable(...args);
    }

    /** Forwards to readableResourceAllowlists. */
    public readableResourceAllowlists(
        ...args: Parameters<typeof readable.readableResourceAllowlists>
    ): ReturnType<typeof readable.readableResourceAllowlists> {
        return readable.readableResourceAllowlists(...args);
    }

    /** Resolves the readable ids of one resource kind against the ids a request asked for. */
    public resolveReadableFilterIds<T extends number | string>(
        ...args: Parameters<typeof readable.resolveReadableFilterIds<T>>
    ): ReturnType<typeof readable.resolveReadableFilterIds<T>> {
        return readable.resolveReadableFilterIds<T>(...args);
    }
}
