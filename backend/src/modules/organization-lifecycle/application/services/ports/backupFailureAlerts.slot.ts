// Slot behind the backup-failure alert port; app wiring fills it before boot.
import type {OrganizationLifecycleBackupFailureAlerts} from '../../../public/ports/organizationLifecycle.backupFailureAlerts.port';
import type {BackupFailureAlertEvent} from '../../../public/types/organizationLifecycle.backupFailureAlerts.types';

// One slot, filled by app wiring before boot.
const slot: {alerts?: OrganizationLifecycleBackupFailureAlerts} = {};

export function setOrganizationLifecycleBackupFailureAlerts(
    alerts: OrganizationLifecycleBackupFailureAlerts | undefined
): void {
    slot.alerts = alerts;
}

/** Sends the event to alerts-notifications; a no-op while unset (an alert, nothing is granted). */
export async function ingestBackupFailureEvent(
    event: BackupFailureAlertEvent
): Promise<void> {
    await slot.alerts?.ingestEvent(event);
}
