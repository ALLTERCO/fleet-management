import type {FirmwareQueuedUnit} from '../../public/types/firmware.jobs.types';
import type {FirmwareOrganizationPurge} from '../../public/types/firmware.types';
import type {FirmwareUnitResult} from './firmware.types';

export type {
    FirmwareApi,
    FirmwareOrganizationPurge
} from '../../public/types/firmware.types';
export type {
    FirmwareFileDownloads,
    FirmwareUploadHandler
} from '../../public/types/firmware.uploads.types';

export interface FirmwareMoveDeps {
    rename: (src: string, dest: string) => Promise<void>;
    copyFile: (src: string, dest: string) => Promise<void>;
    unlink: (src: string) => Promise<void>;
}

export type FirmwareUnitProcessor = (
    unit: FirmwareQueuedUnit
) => Promise<FirmwareUnitResult>;

/** A background loop the module starts at init and stops at shutdown. */
export interface FirmwareBackgroundWork {
    /** Starts the loop; a second call does nothing. */
    start(): void | Promise<void>;
    /** Stops the loop and drops its timers. */
    stop(): void;
    /** True between start and stop. */
    isRunning(): boolean;
}

export interface FirmwareJobWorkerSettings {
    unitTimeoutMs: number;
    pollIntervalMs: number;
    concurrency: number;
    jobTimeoutMs: number;
}

export interface FirmwareSchedulerStoreSettings {
    keyPrefix: string;
    fireClaimTtlSec: number;
}

/** Removes a closed tenant's temporary firmware. */
export interface FirmwareOrganizationPurger {
    /** Deletes the tenant's listed and unlisted temporary images; returns the removed paths. */
    purge(input: FirmwareOrganizationPurge): Promise<{filePaths: string[]}>;
}
