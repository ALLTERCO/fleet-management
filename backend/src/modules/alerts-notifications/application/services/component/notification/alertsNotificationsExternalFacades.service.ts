// The other modules' facades the notification handlers take by parameter: organization reads and channel
// config helpers, and the authorization audit writes. One injectable so NotificationComponent takes them as one.

import {Injectable} from '@nestjs/common';

import {IdentityAccessAuditFacade} from '../../../../../identity-access/public/facade/identityAccess.audit.facade';
import {OrganizationFacade} from '../../../../../organization/public/facade/organization.facade';
import {OrganizationIntegrationConfigFacade} from '../../../../../organization/public/facade/organization.integrationConfig.facade';

/** What the notification handlers take from other modules. */
export interface AlertsNotificationsExternalFacadesContract {
    readonly organization: OrganizationFacade;
    readonly integrationConfig: OrganizationIntegrationConfigFacade;
    readonly audit: IdentityAccessAuditFacade;
}

@Injectable()
export class AlertsNotificationsExternalFacadesService
    implements AlertsNotificationsExternalFacadesContract
{
    public constructor(
        public readonly organization: OrganizationFacade,
        public readonly integrationConfig: OrganizationIntegrationConfigFacade,
        public readonly audit: IdentityAccessAuditFacade
    ) {}
}
