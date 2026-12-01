// identity-access's HTTP guards for other modules' web routes; app layer, like the guards it wraps.
import {Injectable} from '@nestjs/common';

import {authenticateDeletionReceiptToken} from '../../application/services/authn/ExternalTokenUserResolver';
import * as authMiddleware from '../../application/services/web/authMiddleware';
import {selectHttpAuthToken} from '../../application/services/web/authToken';
import {DevicePermissions} from '../../application/services/web/devicePermissions';

/** Express guards and user checks for other modules' web routes. */
@Injectable()
export class IdentityAccessWebGuards {
    public constructor(private readonly devicePermissions: DevicePermissions) {}

    /** Whether the user may execute on the device; false when the check fails. */
    public canExecuteOnDevice(
        ...args: Parameters<DevicePermissions['canExecuteOnDevice']>
    ): ReturnType<DevicePermissions['canExecuteOnDevice']> {
        return this.devicePermissions.canExecuteOnDevice(...args);
    }

    // Getters, not methods: routes pass them unbound as Express middleware, and each read sees the live export.
    /** Rejects with 401/403 unless the request is authenticated. */
    public get isLoggedIn(): typeof authMiddleware.isLoggedIn {
        return authMiddleware.isLoggedIn;
    }
    /** isLoggedIn, but redirects a browser navigation to the login page. */
    public get isLoggedInOrRedirect(): typeof authMiddleware.isLoggedInOrRedirect {
        return authMiddleware.isLoggedInOrRedirect;
    }
    /** Rejects with 403 unless the user is an administrator. */
    public get requiresAdmin(): typeof authMiddleware.requiresAdmin {
        return authMiddleware.requiresAdmin;
    }
    /** A guard that passes when the sender holds any listed "component:operation". */
    public get requiresAnyPermission(): typeof authMiddleware.requiresAnyPermission {
        return authMiddleware.requiresAnyPermission;
    }
    /** Rejects with 403 unless the user is provider support (may act across organizations). */
    public get requiresPlatformAdmin(): typeof authMiddleware.requiresPlatformAdmin {
        return authMiddleware.requiresPlatformAdmin;
    }
    /** Rejects with 403 unless the user may read the audit log. */
    public get requiresAuditView(): typeof authMiddleware.requiresAuditView {
        return authMiddleware.requiresAuditView;
    }
    /** Whether the user may act across organizations. */
    public get userCanCrossOrganizations(): typeof authMiddleware.userCanCrossOrganizations {
        return authMiddleware.userCanCrossOrganizations;
    }
    /** Whether the user may read the audit log. */
    public get userCanViewAuditLog(): typeof authMiddleware.userCanViewAuditLog {
        return authMiddleware.userCanViewAuditLog;
    }
    /** The token a request carries, or an empty string. */
    public selectHttpAuthToken(
        ...args: Parameters<typeof selectHttpAuthToken>
    ): ReturnType<typeof selectHttpAuthToken> {
        return selectHttpAuthToken(...args);
    }
    /** The subject and issuer a deletion receipt token proves; undefined when it proves none. */
    public authenticateDeletionReceiptToken(
        ...args: Parameters<typeof authenticateDeletionReceiptToken>
    ): ReturnType<typeof authenticateDeletionReceiptToken> {
        return authenticateDeletionReceiptToken(...args);
    }
}
