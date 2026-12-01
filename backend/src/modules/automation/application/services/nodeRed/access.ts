// Editor and RPC share canManageAutomations; reading = writing, as a flow can hold webhook URLs and tokens.

import {tuning} from '@platform/config/tuning';

import {permissionMatches} from '../../utils/automationAccess.util';

import type {AutomationPrincipal} from '../../types/automationAccess.types';

/** The one rule. Everything else here adapts onto it. */
export function automationAccessAllowed(
    principal: AutomationPrincipal
): boolean {
    if (!principal.authenticated) return false;
    if (principal.denied) return false;
    if (principal.hasCredentialBoundary) {
        return (
            principal.credentialCoversTenant === true && principal.policyAllows
        );
    }
    if (principal.isAdmin) return true;
    if (principal.policyAllows) return true;
    if (principal.permissions.includes('*')) return true;

    // `integration:*` kept for admins who had it before the rename.
    const required = [
        ...tuning.nodeRed.uiPermissions,
        'integration:*',
        'integration:update'
    ];
    return required.some((need) =>
        principal.permissions.some((granted) =>
            permissionMatches(granted, need)
        )
    );
}
