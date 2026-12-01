import {isDevMode} from '../../../../../platform/config/devMode';
import {peekDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import {getDeploymentTopology} from '../identity/DeploymentTopology';
import {canPerformComponentOperation} from './evaluator/componentPermission';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {LogScope} from '../../../../../platform/shared/services/logScope';
import type {LogAuthority} from '../../../public/types/identityAccess.logAuthority.types';

// Provider support acting in a tenant, marked on its audit rows.
export function isProviderSupport(sender: Caller): boolean {
    return sender.isPlatformAdmin();
}

export function canCrossOrganizationBoundary(sender: Caller): boolean {
    return sender.canCrossOrganizations();
}

// Senders whose events are not limited to one tenant: backend-internal callers
// and cross-tenant platform admins. Every other sender stays in its own tenant.
export function receivesEveryTenantEvent(sender: Caller): boolean {
    return sender.isTrusted() || canCrossOrganizationBoundary(sender);
}

// One-organization install: the operator runs it for its own single tenant.
// Self-hosted (oss) pinned to one client org counts even with a separate
// platform org; SaaS or an unknown mode fails closed. Dev mode has no Zitadel.
export function isSingleOrganizationInstall(): boolean {
    if (isDevMode()) return true;
    const {platformOrgId, clientOrgId} = getDeploymentTopology();
    if (platformOrgId !== undefined && platformOrgId === clientOrgId) {
        return true;
    }
    return (
        peekDeploymentMode() === 'oss' &&
        platformOrgId !== undefined &&
        clientOrgId !== undefined
    );
}

// What a session's grant lets it read of the server log; the part that does not
// depend on the install, so a listener can cache it per shape version.
export function logAuthorityOf(sender: Caller): LogAuthority {
    if (receivesEveryTenantEvent(sender)) return 'every';
    // A platform admin pinned to one tenant's process operates it.
    if (sender.isPlatformAdmin()) return 'operator';
    if (sender.hasFullTenantAuthority()) return 'admin';
    if (canPerformComponentOperation(sender, 'devices', 'read').allowed) {
        return 'device';
    }
    return 'none';
}

// The lines a tenant listener gets: every line; its tenant's lines and the
// untagged ones; its tenant's safe lines; the safe lines of devices it reads.
export type LogReach =
    | 'every'
    | 'tenant-all'
    | 'tenant-safe'
    | 'device-safe'
    | 'none';

// One rule for Console.Log delivery and canViewServerLogs. On a one-organization
// install (or in dev mode) the tenant admin is the operator.
export function logReach(
    authority: LogAuthority,
    singleOrg: boolean
): LogReach {
    switch (authority) {
        case 'every':
            return 'every';
        case 'operator':
            return 'tenant-all';
        case 'admin':
            return singleOrg ? 'tenant-all' : 'tenant-safe';
        case 'device':
            return 'device-safe';
        default:
            return 'none';
    }
}

// Whether a session can be sent any log line, for the UI to show a no-access
// state. The install kind only picks between two reaches that both send lines.
export function mayReceiveServerLog(sender: Caller): boolean {
    return (
        logReach(logAuthorityOf(sender), isSingleOrganizationInstall()) !==
        'none'
    );
}

// Process-wide health and diagnostics are the operator's: every tenant's
// support, a platform admin in this process, or the admin of a one-org install.
export function canReadServerHealth(sender: Caller): boolean {
    const reach = logReach(
        logAuthorityOf(sender),
        isSingleOrganizationInstall()
    );
    return reach === 'every' || reach === 'tenant-all';
}

// The tenant a caller's log lines belong to. A cross-tenant caller acts on any
// tenant, so its own tenant would be the wrong one to name: its lines have
// none. A caller with no tenant (internal work) keeps the scope it runs in.
export function logScopeForSender(sender: Caller): LogScope | null | undefined {
    if (canCrossOrganizationBoundary(sender)) return null;
    const tenantId = sender.getOrganizationId();
    return tenantId === undefined ? undefined : {tenantId};
}
