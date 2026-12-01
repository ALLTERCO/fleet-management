// Plain types organization's facade takes or returns (TARGET 6.4).
import type {AssignmentScope} from '@contracts/assignment';
import type {OrganizationProfile} from '@contracts/organization';

/** An organization's profile with its timezone and locale defaults filled in. */
export type ResolvedOrganizationProfile = Omit<
    OrganizationProfile,
    'timezoneDefault' | 'localeDefault'
> & {
    timezoneDefault: string;
    localeDefault: string;
};

/** The one thing the formatter context needs from a sender: its organization. */
export interface FormatterContextSender {
    getOrganizationId(): string | undefined;
}

/** Loads an organization's profile; injectable so the build is testable without a database. */
export interface FormatterContextLoaders {
    loadProfile(orgId: string): Promise<OrganizationProfile>;
}

/** The user a persistent job acts for, snapshotted when the job is queued. */
export interface UserJobAuthority {
    kind: 'user';
    tenantId: string;
    userId: string;
    username?: string;
    credentialId?: string;
    credentialBoundary?: AssignmentScope;
    operation: 'update' | 'execute';
    sourceIp?: string;
}

/** A system service a persistent job acts for. */
interface SystemJobAuthority {
    kind: 'system';
    tenantId: string;
    service: 'firmware-auto-update';
    channel: 'stable' | 'beta';
}

/** Who a persistent job acts for. */
export type JobAuthority = UserJobAuthority | SystemJobAuthority;

/** What a new certificate push job needs. */
export interface CreateCertificateJobQuery {
    tenantId: string;
    certificateId: string;
    slot: string;
    target: unknown;
    createdBy: string;
    authority: JobAuthority;
}

/** The devices a certificate push job queues one unit for each. */
export interface EnqueueCertificateTargetsQuery {
    tenantId: string;
    jobId: string;
    certificateId: string;
    slot: string;
    deviceIds: string[];
}

/** One queued backup unit claimed for a worker or a component. */
export interface BackupQueuedUnit {
    id: number;
    job_id: string;
    tenant_id: string;
    logical_device_id: number;
    device_id: string;
    mode: 'create' | 'restore';
    target_summary: Record<string, unknown>;
    authority: JobAuthority;
    execution_id: string;
}

/** The organization and device a backup was captured for, with the device's current owner. */
export interface BackupDeviceOwnership {
    organizationId: string;
    device: {
        id: number | null;
        external_id: string;
    };
    currentExternalId: string | null;
    currentOrganizationId: string | null;
}

/** A backup's organization and device whose current owner is to be resolved. */
export interface BackupDeviceOwnershipProbe {
    backupId: string;
    organizationId: string;
    device: {
        id: number | null;
        external_id: string;
    };
}

/** What a new backup job needs. */
export interface CreateBackupJobQuery {
    tenantId: string;
    target: unknown;
    mode: 'create' | 'restore';
    createdBy: string;
    idempotencyKey?: string;
    requestHash: string;
    authority: JobAuthority;
}

/** The backup job id and whether this call created it. */
export interface CreatedBackupJob {
    jobId: string;
    created: boolean;
}

/** The devices a backup job queues one unit for each. */
export interface EnqueueBackupTargetsQuery {
    tenantId: string;
    jobId: string;
    deviceIds: string[];
}

/** What a new credential push job needs. */
export interface CreateCredentialJobQuery {
    tenantId: string;
    target: unknown;
    mode: 'set' | 'rotate' | 'clear';
    createdBy: string;
    authority: JobAuthority;
}

/** The row a credential push worker takes from the queue. */
export interface CredentialPushRow {
    id: number;
    job_id: string;
    device_id: string;
    status: string;
    last_error: string | null;
}
