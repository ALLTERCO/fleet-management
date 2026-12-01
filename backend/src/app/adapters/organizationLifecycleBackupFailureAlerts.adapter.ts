import {Injectable} from '@nestjs/common';

import {AlertsNotificationsFacade} from '../../modules/alerts-notifications/public/facade/alertsNotifications.facade';
import {OrganizationLifecycleBackupFailureAlerts} from '../../modules/organization-lifecycle/public/ports/organizationLifecycle.backupFailureAlerts.port';

import type {BackupFailureAlertEvent} from '../../modules/organization-lifecycle/public/types/organizationLifecycle.backupFailureAlerts.types';

/** organization-lifecycle's backup-failure alert port over the alerts-notifications facade. */
@Injectable()
export class OrganizationLifecycleBackupFailureAlertsAdapter
    implements OrganizationLifecycleBackupFailureAlerts
{
    constructor(private readonly alerts: AlertsNotificationsFacade) {}

    public ingestEvent(event: BackupFailureAlertEvent): Promise<void> {
        return this.alerts.ingestEvent(event);
    }
}
