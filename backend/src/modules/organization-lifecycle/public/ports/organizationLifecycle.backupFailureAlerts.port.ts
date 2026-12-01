// Alert on a failed device backup; app provides the adapter and fills the internal slot while Nest builds.
import type {BackupFailureAlertEvent} from '../types/organizationLifecycle.backupFailureAlerts.types';

/** The backup-failure alerts organization-lifecycle forwards to alerts-notifications. */
export abstract class OrganizationLifecycleBackupFailureAlerts {
    /** Hands one backup-failure event to the alert engine. */
    public abstract ingestEvent(event: BackupFailureAlertEvent): Promise<void>;
}
