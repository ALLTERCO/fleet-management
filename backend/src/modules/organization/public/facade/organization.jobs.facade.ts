// organization's job unit functions for backup, certificate and credential pushes; every method forwards, nothing runs at construction.
import {Injectable} from '@nestjs/common';

import {
    getBackupUnitCounts,
    listQueuedBackupUnits,
    markBackupUnitDone,
    markBackupUnitFailed,
    markCertificateUnit,
    markCredentialUnit,
    reclaimStaleBackupUnits
} from '../../application/services/jobs/repository';
import {LOGICAL_DEVICE_LOCK_NAMESPACE} from '../../application/utils/jobRepository.utils';

/** The backup, certificate and credential unit functions other modules' workers take from organization. */
@Injectable()
export class OrganizationJobsFacade {
    /** The advisory lock namespace that serializes work on one logical device. */
    public get logicalDeviceLockNamespace(): number {
        return LOGICAL_DEVICE_LOCK_NAMESPACE;
    }

    /** Lists the queued backup units. */
    public listQueuedBackupUnits(
        ...args: Parameters<typeof listQueuedBackupUnits>
    ): ReturnType<typeof listQueuedBackupUnits> {
        return listQueuedBackupUnits(...args);
    }

    /** Marks a backup unit done. */
    public markBackupUnitDone(
        ...args: Parameters<typeof markBackupUnitDone>
    ): ReturnType<typeof markBackupUnitDone> {
        return markBackupUnitDone(...args);
    }

    /** Marks a backup unit failed. */
    public markBackupUnitFailed(
        ...args: Parameters<typeof markBackupUnitFailed>
    ): ReturnType<typeof markBackupUnitFailed> {
        return markBackupUnitFailed(...args);
    }

    /** Counts a backup job's pending and failed units. */
    public getBackupUnitCounts(
        ...args: Parameters<typeof getBackupUnitCounts>
    ): ReturnType<typeof getBackupUnitCounts> {
        return getBackupUnitCounts(...args);
    }

    /** Puts backup units stuck in progress back in the queue. */
    public reclaimStaleBackupUnits(
        ...args: Parameters<typeof reclaimStaleBackupUnits>
    ): ReturnType<typeof reclaimStaleBackupUnits> {
        return reclaimStaleBackupUnits(...args);
    }

    /** Records the outcome of one certificate push unit. */
    public markCertificateUnit(
        ...args: Parameters<typeof markCertificateUnit>
    ): ReturnType<typeof markCertificateUnit> {
        return markCertificateUnit(...args);
    }

    /** Records the outcome of one credential push unit. */
    public markCredentialUnit(
        ...args: Parameters<typeof markCredentialUnit>
    ): ReturnType<typeof markCredentialUnit> {
        return markCredentialUnit(...args);
    }
}
