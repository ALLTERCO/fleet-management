import {callMethod, queryRows} from '@platform/database/PostgresProvider';

import {createJobRepository} from '../../utils/jobRepository.utils';
import {createJobCapabilities} from '../../utils/organizationJobCapabilities.util';
import {jobAuthorityAllowsAllTargets} from './control';

import type {
    BackupDeviceOwnership,
    BackupDeviceOwnershipProbe,
    BackupQueuedUnit,
    CreatedBackupJob,
    JobAuthority
} from '../../../public/types/organization.types';
import type {
    BackupUnitCounts,
    CreatedFirmwareJob,
    CredentialPushRow,
    FirmwareQueuedUnit,
    FirmwareUnitCounts,
    JobControlContext
} from '../../types/organizationJobRepository.types';

export type {
    BackupDeviceOwnership,
    BackupDeviceOwnershipProbe,
    BackupQueuedUnit,
    BackupUnitCounts,
    CreatedBackupJob,
    CreatedFirmwareJob,
    CredentialPushRow,
    FirmwareQueuedUnit,
    FirmwareUnitCounts,
    JobAuthority,
    JobControlContext
};

const defaultRepository = createJobRepository(queryRows, callMethod);

export const listActiveJobs = defaultRepository.listActiveJobs;
export const getJob = defaultRepository.getJob;
export const markJobRunning = defaultRepository.markJobRunning;
export const markCertificateUnit = defaultRepository.markCertificateUnit;
export const markCredentialUnit = defaultRepository.markCredentialUnit;
export const listQueuedBackupUnits = defaultRepository.listQueuedBackupUnits;
export const markBackupUnitDone = defaultRepository.markBackupUnitDone;
export const markBackupUnitFailed = defaultRepository.markBackupUnitFailed;
export const getBackupUnitCounts = defaultRepository.getBackupUnitCounts;
export const backupCaptureOrgs = defaultRepository.backupCaptureOrgs;
export const backupCaptureOwners = defaultRepository.backupCaptureOwners;
export const resolveBackupDeviceOwners =
    defaultRepository.resolveBackupDeviceOwners;
export const reclaimStaleBackupUnits =
    defaultRepository.reclaimStaleBackupUnits;
export const listQueuedFirmwareUnits =
    defaultRepository.listQueuedFirmwareUnits;
export const markFirmwareUnitsProgress =
    defaultRepository.markFirmwareUnitsProgress;
export const markFirmwareUnitDone = defaultRepository.markFirmwareUnitDone;
export const markFirmwareUnitFailed = defaultRepository.markFirmwareUnitFailed;
export const getFirmwareUnitCounts = defaultRepository.getFirmwareUnitCounts;
export const reclaimStaleFirmwareUnits =
    defaultRepository.reclaimStaleFirmwareUnits;
export const finishJob = defaultRepository.finishJob;
export const createCertificateJob = defaultRepository.createCertificateJob;
export const enqueueCertificateTargets =
    defaultRepository.enqueueCertificateTargets;
export const createCredentialJob = defaultRepository.createCredentialJob;
export const createBackupJob = defaultRepository.createBackupJob;
export const enqueueBackupTargets = defaultRepository.enqueueBackupTargets;
export const createFirmwareJob = defaultRepository.createFirmwareJob;
export const enqueueFirmwareTargets = defaultRepository.enqueueFirmwareTargets;
export const prepareUnitDispatch = defaultRepository.prepareUnitDispatch;
export const stopUnitBeforeDispatch = defaultRepository.stopUnitBeforeDispatch;
export const cancelJob = defaultRepository.cancelJob;
export const resumeJob = defaultRepository.resumeJob;
export const getJobControlContext = defaultRepository.getJobControlContext;

export const jobCapabilitiesFor = createJobCapabilities(
    defaultRepository.getJobControlContext,
    jobAuthorityAllowsAllTargets
);
