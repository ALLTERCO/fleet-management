// The backup-failure alert organization-lifecycle reports: plain data, no device object.

/** One failed device backup or restore, as handed to the alert side. */
export interface BackupFailureAlertEvent {
    kind: 'backup_operation_failed';
    organizationId: string;
    shellyID: string;
    errorMessage: string;
}
