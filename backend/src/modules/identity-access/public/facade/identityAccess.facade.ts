// identity-access's permission checks for other modules (TARGET 6.1).
// Stateless: every check asks today's evaluator; nothing is cached here.
import {Injectable} from '@nestjs/common';

import * as authzAudit from '../../application/services/authz/audit/AuthzAuditWriter';
import * as crossOrg from '../../application/services/authz/crossOrg';
import * as organizationCacheVersions from '../../application/services/authz/organizationCacheVersions';
import * as authzPermissions from '../../application/services/component/authzPermissions';
import {parseGroupPolicyEnv} from '../../application/services/identityAccessGroupPolicy.service';
import {readyGroupPolicy} from '../../application/services/ports/groupPolicy.slot';
import * as unauthorized from '../../application/services/user/identityAccessUnauthorizedUser.service';
import * as tokenUser from '../../application/services/user/tokenUser';
import * as evaluator from '../../application/utils/authz/evaluator';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {user_t} from '../../../../platform/rpc/types';
import type {
    ComponentName,
    CrudOperation,
    UiCapabilities
} from '../../../../types/api/permissions';
import type {GroupPolicyConfig} from '../../application/services/identityAccessGroupPolicy.service';
import type {
    ReportDownloadedAuditInput,
    ReportGeneratedAuditInput
} from '../types/identityAccess.authzAudit.types';
import type {
    AuthzDecision,
    ReadableResourceAllowlists,
    ResourceId
} from '../types/identityAccess.types';

/** The permission checks, group policy and access-cache versions other modules ask identity-access. */
@Injectable()
export class IdentityAccessFacade {
    /** The group-type policy settings, parsed once from the environment. */
    public groupPolicy(): GroupPolicyConfig {
        return readyGroupPolicy();
    }

    /** Throws when a FM_GROUP_POLICY_* env value is invalid; boot calls it before Nest builds the provider. */
    public assertGroupPolicyEnv(): void {
        parseGroupPolicyEnv();
    }

    /** Whether the sender may act across organizations. */
    public canCrossOrganizationBoundary(sender: Caller): boolean {
        return evaluator.canCrossOrganizationBoundary(sender);
    }

    /** Whether the sender may read the authorization audit log. */
    public canViewAuditLog(sender: Caller): boolean {
        return evaluator.canViewAuditLog(sender);
    }

    /** Whether the sender may update the organization's settings tenant-wide. */
    public canManageOrganizationSettings(sender: Caller): boolean {
        return evaluator.canManageOrganizationSettings(sender);
    }

    /** Whether the sender may use platform administration. */
    public canUsePlatformAdmin(sender: Caller): boolean {
        return evaluator.canUsePlatformAdmin(sender);
    }

    /** Whether the sender may use tenant administration. */
    public canUseTenantAdmin(sender: Caller): boolean {
        return evaluator.canUseTenantAdmin(sender);
    }

    /** Whether the sender is authenticated for reads. */
    public canUseAuthenticatedRead(sender: Caller): boolean {
        return evaluator.canUseAuthenticatedRead(sender);
    }

    /** Whether the sender is authenticated and may write. */
    public canUseAuthenticatedWrite(sender: Caller): boolean {
        return evaluator.canUseAuthenticatedWrite(sender);
    }

    /** Whether the sender holds full tenant authority. */
    public hasTenantAdminAuthority(sender: Caller): boolean {
        return evaluator.hasTenantAdminAuthority(sender);
    }

    /** Whether the sender holds full tenant authority for one operation. */
    public hasTenantAdminAuthorityFor(
        sender: Caller,
        component: ComponentName | null,
        operation: CrudOperation
    ): boolean {
        return evaluator.hasTenantAdminAuthorityFor(
            sender,
            component,
            operation
        );
    }

    /** Whether the sender is reported as a tenant administrator. */
    public reportsTenantAdmin(sender: Caller): boolean {
        return evaluator.reportsTenantAdmin(sender);
    }

    /** Rejects unless the sender may update every listed device. */
    public assertDeviceUpdateAccess(
        sender: Caller,
        shellyIDs: string[]
    ): Promise<void> {
        return evaluator.assertDeviceUpdateAccess(sender, shellyIDs);
    }

    // Rest args keep the caller's arity: an omitted itemId stays omitted.
    /** The decision for one CRUD operation on a component (optionally one item). */
    public canPerformComponentOperation(
        ...args: [
            sender: Caller | undefined,
            component: ComponentName,
            operation: CrudOperation,
            itemId?: ResourceId
        ]
    ): AuthzDecision {
        return evaluator.canPerformComponentOperation(...args);
    }

    /** The same decision as canPerformComponentOperation, resolved async. */
    public canPerformComponentOperationAsync(
        ...args: [
            sender: Caller | undefined,
            component: ComponentName,
            operation: CrudOperation,
            itemId?: ResourceId
        ]
    ): Promise<AuthzDecision> {
        return evaluator.canPerformComponentOperationAsync(...args);
    }

    /** Throws unless the sender may perform the operation; returns the decision. */
    public requireComponentPermission(
        ...args: [
            sender: Caller | undefined,
            component: ComponentName,
            operation: CrudOperation,
            itemId?: ResourceId
        ]
    ): AuthzDecision {
        return evaluator.requireComponentPermission(...args);
    }

    /** Rejects unless the sender may perform the operation. */
    public requireComponentPermissionAsync(
        ...args: [
            sender: Caller | undefined,
            component: ComponentName,
            operation: CrudOperation,
            itemId?: ResourceId
        ]
    ): Promise<AuthzDecision> {
        return evaluator.requireComponentPermissionAsync(...args);
    }

    /** Whether a decision allows the operation. */
    public isComponentPermissionAllowed(decision: AuthzDecision): boolean {
        return evaluator.isComponentPermissionAllowed(decision);
    }

    /** Whether the sender holds the operation on the whole tenant. */
    public hasTenantWideComponentPermission(
        sender: Caller,
        component: ComponentName,
        operation: CrudOperation
    ): Promise<boolean> {
        return evaluator.hasTenantWideComponentPermission(
            sender,
            component,
            operation
        );
    }

    /** Rejects unless the sender holds the operation on the whole tenant. */
    public requireTenantWideComponentPermission(
        sender: Caller,
        component: ComponentName,
        operation: CrudOperation
    ): Promise<void> {
        return evaluator.requireTenantWideComponentPermission(
            sender,
            component,
            operation
        );
    }

    /** The ids the sender may read, per resource kind (null means all). */
    public readableResourceAllowlistsAsync(
        sender: Caller
    ): Promise<ReadableResourceAllowlists> {
        return evaluator.readableResourceAllowlistsAsync(sender);
    }

    /** The UI capabilities shown to the sender. */
    public resolveUiCapabilities(sender: Caller | undefined): UiCapabilities {
        return evaluator.resolveUiCapabilities(sender);
    }

    /** Whether the sender may execute on every listed device (false for an empty list). */
    public canExecuteEveryDevice(
        sender: Caller,
        shellyIDs: readonly string[]
    ): Promise<boolean> {
        return authzPermissions.canExecuteEveryDevice(sender, shellyIDs);
    }

    /** Whether the sender may read authorization settings. */
    public canViewAuthz(sender: Caller): boolean {
        return authzPermissions.canViewAuthz(sender);
    }

    /** Whether the sender may read shared media assets. */
    public canViewSharedMediaAssets(sender: Caller): boolean {
        return authzPermissions.canViewSharedMediaAssets(sender);
    }

    /** Whether the sender may manage shared media assets. */
    public canManageSharedMediaAssets(sender: Caller): boolean {
        return authzPermissions.canManageSharedMediaAssets(sender);
    }

    /** Whether the sender may read server health. */
    public canReadServerHealth(sender: Caller): boolean {
        return crossOrg.canReadServerHealth(sender);
    }

    /** The user object that marks a request without a logged-in user (the same object every time). */
    public unauthorizedUser(): user_t {
        return unauthorized.UNAUTHORIZED_USER;
    }

    /** The audit actor id for a user: its id, else its name, else 'admin'. */
    public authzAuditActor(user?: {
        username?: string;
        userId?: string;
    }): string {
        return authzAudit.authzAuditActor(user);
    }

    /** Records a report or export download in the authorization audit; never rejects. */
    public writeReportDownloaded(
        input: ReportDownloadedAuditInput
    ): Promise<void> {
        return authzAudit.readyAuthzAuditWriter().writeReportDownloaded(input);
    }

    /** Records a generated report in the authorization audit. */
    public writeReportGenerated(
        input: ReportGeneratedAuditInput
    ): Promise<void> {
        return authzAudit.readyAuthzAuditWriter().writeReportGenerated(input);
    }

    // Rest args keep the caller's arity: an omitted sourceIp stays omitted.
    /** The user behind a token, or undefined when the token is missing or invalid. */
    public getUserFromToken(
        ...args: [token: string | undefined, sourceIp?: string]
    ): Promise<user_t | undefined> {
        return tokenUser.getUserFromToken(...args);
    }

    /** The organization's access version; a bump invalidates cached access. */
    public getOrganizationAccessVersion(orgId: string): number {
        return organizationCacheVersions.getOrganizationAccessVersion(orgId);
    }

    /** Invalidates the organization's cached access. */
    public bumpOrganizationAccessVersion(orgId: string): void {
        organizationCacheVersions.bumpOrganizationAccessVersion(orgId);
    }

    /** How many organizations hold an access version. */
    public getOrganizationAccessVersionOrgCount(): number {
        return organizationCacheVersions.getOrganizationAccessVersionOrgCount();
    }

    /** The organization's device-group metadata version. */
    public getDeviceGroupMetadataVersion(orgId: string): number {
        return organizationCacheVersions.getDeviceGroupMetadataVersion(orgId);
    }

    /** Invalidates the organization's cached device-group metadata. */
    public bumpDeviceGroupMetadataVersion(orgId: string): void {
        organizationCacheVersions.bumpDeviceGroupMetadataVersion(orgId);
    }

    /** How many organizations hold a device-group metadata version. */
    public getDeviceGroupMetadataVersionOrgCount(): number {
        return organizationCacheVersions.getDeviceGroupMetadataVersionOrgCount();
    }
}

// Bridge for callers that are not Nest providers yet; Nest code injects IdentityAccessFacade.
export const identityAccess = new IdentityAccessFacade();
