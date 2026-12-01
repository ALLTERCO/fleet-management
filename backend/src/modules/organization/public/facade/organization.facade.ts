// organization's functions for other modules; every method forwards, nothing is kept here.
import {Injectable} from '@nestjs/common';

import {buildFormatterContext} from '../../application/services/formatterContext';
import {
    restoreCurrentUserAuthority,
    snapshotJobAuthority
} from '../../application/services/jobs/control';
import {
    backupCaptureOwners,
    createBackupJob,
    createCertificateJob,
    createCredentialJob,
    enqueueBackupTargets,
    enqueueCertificateTargets,
    resolveBackupDeviceOwners
} from '../../application/services/jobs/repository';
import {
    getOrganizationProfile,
    readOrganizationProfile
} from '../../application/services/organizationModel';
import {buildSystemBootstrap} from '../../application/services/runtimeBootstrap';

import type {SystemBootstrapResponse} from '@contracts/system';
import type {Caller} from '@platform/rpc/Caller';
import type {FormatterContext} from '@platform/shared/utils/localeNumber';
import type {
    BackupDeviceOwnership,
    BackupDeviceOwnershipProbe,
    CreateBackupJobQuery,
    CreateCertificateJobQuery,
    CreateCredentialJobQuery,
    CreatedBackupJob,
    EnqueueBackupTargetsQuery,
    EnqueueCertificateTargetsQuery,
    FormatterContextLoaders,
    FormatterContextSender,
    ResolvedOrganizationProfile,
    UserJobAuthority
} from '../types/organization.types';

/** What other modules take from organization. */
@Injectable()
export class OrganizationFacade {
    /** Builds the caller's locale, currency and unit system from its organization. */
    public buildFormatterContext(
        sender: FormatterContextSender,
        loaders?: FormatterContextLoaders
    ): Promise<FormatterContext> {
        return buildFormatterContext(sender, loaders);
    }

    /** Builds the system bootstrap response for the caller. */
    public buildSystemBootstrap(
        sender: Caller
    ): Promise<SystemBootstrapResponse> {
        return buildSystemBootstrap(sender);
    }

    /** Snapshots the authenticated user a persistent job will act for. */
    public snapshotJobAuthority(
        sender: Caller,
        tenantId: string,
        operation: 'update' | 'execute'
    ): UserJobAuthority {
        return snapshotJobAuthority(sender, tenantId, operation);
    }

    /** Rebuilds the sender for a snapshotted user, or null when the authority is stale. */
    public restoreCurrentUserAuthority(
        authority: UserJobAuthority
    ): Promise<Caller | null> {
        return restoreCurrentUserAuthority(authority);
    }

    /** Reads an organization's profile, creating it with defaults when it is missing. */
    public getOrganizationProfile(
        orgId: string
    ): Promise<ResolvedOrganizationProfile> {
        return getOrganizationProfile(orgId);
    }

    /** Reads an organization's profile, or null when it has none; nothing is created. */
    public readOrganizationProfile(
        orgId: string
    ): ReturnType<typeof readOrganizationProfile> {
        return readOrganizationProfile(orgId);
    }

    /** Creates a credential push job and returns its id. */
    public createCredentialJob(
        query: CreateCredentialJobQuery
    ): Promise<string> {
        return createCredentialJob(query);
    }

    /** Creates a certificate push job and returns its id. */
    public createCertificateJob(
        query: CreateCertificateJobQuery
    ): Promise<string> {
        return createCertificateJob(query);
    }

    /** Queues one certificate push unit per device for a job. */
    public enqueueCertificateTargets(
        query: EnqueueCertificateTargetsQuery
    ): Promise<void> {
        return enqueueCertificateTargets(query);
    }

    /** Reads each backup's captured organization and device with the device's current owner. */
    public backupCaptureOwners(
        backupIds: string[]
    ): Promise<Map<string, BackupDeviceOwnership>> {
        return backupCaptureOwners(backupIds);
    }

    /** Resolves the current owner of each probed backup device. */
    public resolveBackupDeviceOwners(
        probes: BackupDeviceOwnershipProbe[]
    ): Promise<Map<string, BackupDeviceOwnership>> {
        return resolveBackupDeviceOwners(probes);
    }

    /** Creates a backup job, or returns the one an idempotency key already made. */
    public createBackupJob(
        query: CreateBackupJobQuery
    ): Promise<CreatedBackupJob> {
        return createBackupJob(query);
    }

    /** Queues one backup unit per device for a job. */
    public enqueueBackupTargets(
        query: EnqueueBackupTargetsQuery
    ): Promise<void> {
        return enqueueBackupTargets(query);
    }
}

/** Temporary bridge instance for modules that are not Nest providers yet. */
export const organization = new OrganizationFacade();
