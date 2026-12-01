import {isDevMode} from '../../../../../platform/config/devMode';

import type {Caller} from '../../../../../platform/rpc/Caller';

// Dev mode has no Zitadel to mark a platform admin, so the tenant admin stands in.
export function devTenantAdminStandsIn(sender: Caller): boolean {
    return isDevMode() && sender.hasFullTenantAuthority();
}
