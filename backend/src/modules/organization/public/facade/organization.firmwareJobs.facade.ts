// organization's job functions for firmware; every method forwards, nothing is kept here.
import {Injectable} from '@nestjs/common';

import {
    firmwareAutoUpdateAuthority,
    jobAuthorityAllowsDispatch,
    registerSystemJobAuthorityChecker
} from '../../application/services/jobs/control';
import {
    emitJobUnitUpdated,
    emitJobUpdated
} from '../../application/services/jobs/events';
import {
    createFirmwareJob,
    enqueueFirmwareTargets,
    finishJob,
    getFirmwareUnitCounts,
    listQueuedFirmwareUnits,
    markFirmwareUnitDone,
    markFirmwareUnitFailed,
    markFirmwareUnitsProgress,
    markJobRunning,
    prepareUnitDispatch,
    reclaimStaleFirmwareUnits,
    stopUnitBeforeDispatch
} from '../../application/services/jobs/repository';

/** The job control, event and unit functions firmware takes from organization. */
@Injectable()
export class OrganizationFirmwareJobsFacade {
    /** The system authority an auto-update job runs with. */
    public firmwareAutoUpdateAuthority(
        ...args: Parameters<typeof firmwareAutoUpdateAuthority>
    ): ReturnType<typeof firmwareAutoUpdateAuthority> {
        return firmwareAutoUpdateAuthority(...args);
    }

    /** Sets the check that decides whether a system job may still touch a device. */
    public registerSystemJobAuthorityChecker(
        ...args: Parameters<typeof registerSystemJobAuthorityChecker>
    ): ReturnType<typeof registerSystemJobAuthorityChecker> {
        return registerSystemJobAuthorityChecker(...args);
    }

    /** True when the job's authority still allows sending to the device. */
    public jobAuthorityAllowsDispatch(
        ...args: Parameters<typeof jobAuthorityAllowsDispatch>
    ): ReturnType<typeof jobAuthorityAllowsDispatch> {
        return jobAuthorityAllowsDispatch(...args);
    }

    /** Publishes a job's new state to the organization. */
    public emitJobUpdated(
        ...args: Parameters<typeof emitJobUpdated>
    ): ReturnType<typeof emitJobUpdated> {
        return emitJobUpdated(...args);
    }

    /** Publishes a unit's new state to the organization. */
    public emitJobUnitUpdated(
        ...args: Parameters<typeof emitJobUnitUpdated>
    ): ReturnType<typeof emitJobUnitUpdated> {
        return emitJobUnitUpdated(...args);
    }

    /** Creates the job, or returns the one stored under the idempotency key. */
    public createFirmwareJob(
        ...args: Parameters<typeof createFirmwareJob>
    ): ReturnType<typeof createFirmwareJob> {
        return createFirmwareJob(...args);
    }

    /** Queues one unit per device for the job. */
    public enqueueFirmwareTargets(
        ...args: Parameters<typeof enqueueFirmwareTargets>
    ): ReturnType<typeof enqueueFirmwareTargets> {
        return enqueueFirmwareTargets(...args);
    }

    /** Marks the job done or failed; undefined when it was not found. */
    public finishJob(
        ...args: Parameters<typeof finishJob>
    ): ReturnType<typeof finishJob> {
        return finishJob(...args);
    }

    /** How many of the job's units are still pending and how many failed. */
    public getFirmwareUnitCounts(
        ...args: Parameters<typeof getFirmwareUnitCounts>
    ): ReturnType<typeof getFirmwareUnitCounts> {
        return getFirmwareUnitCounts(...args);
    }

    /** Up to limit queued units, picked fairly across jobs. */
    public listQueuedFirmwareUnits(
        ...args: Parameters<typeof listQueuedFirmwareUnits>
    ): ReturnType<typeof listQueuedFirmwareUnits> {
        return listQueuedFirmwareUnits(...args);
    }

    /** Marks the unit done; false when another execution owns it. */
    public markFirmwareUnitDone(
        ...args: Parameters<typeof markFirmwareUnitDone>
    ): ReturnType<typeof markFirmwareUnitDone> {
        return markFirmwareUnitDone(...args);
    }

    /** Marks the unit failed; false when another execution owns it. */
    public markFirmwareUnitFailed(
        ...args: Parameters<typeof markFirmwareUnitFailed>
    ): ReturnType<typeof markFirmwareUnitFailed> {
        return markFirmwareUnitFailed(...args);
    }

    /** Stores progress for the units; returns the ids that were updated. */
    public markFirmwareUnitsProgress(
        ...args: Parameters<typeof markFirmwareUnitsProgress>
    ): ReturnType<typeof markFirmwareUnitsProgress> {
        return markFirmwareUnitsProgress(...args);
    }

    /** Marks the job running; undefined when it was not found. */
    public markJobRunning(
        ...args: Parameters<typeof markJobRunning>
    ): ReturnType<typeof markJobRunning> {
        return markJobRunning(...args);
    }

    /** Moves the unit to dispatching; false when the unit must not be sent. */
    public prepareUnitDispatch(
        ...args: Parameters<typeof prepareUnitDispatch>
    ): ReturnType<typeof prepareUnitDispatch> {
        return prepareUnitDispatch(...args);
    }

    /** Stops the unit before it is sent; false when the execution lost it. */
    public stopUnitBeforeDispatch(
        ...args: Parameters<typeof stopUnitBeforeDispatch>
    ): ReturnType<typeof stopUnitBeforeDispatch> {
        return stopUnitBeforeDispatch(...args);
    }

    /** Reclaims units stuck past the timeout; returns how many. */
    public reclaimStaleFirmwareUnits(
        ...args: Parameters<typeof reclaimStaleFirmwareUnits>
    ): ReturnType<typeof reclaimStaleFirmwareUnits> {
        return reclaimStaleFirmwareUnits(...args);
    }
}
