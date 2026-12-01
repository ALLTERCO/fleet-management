// Injection tokens for plain values (loggers, settings, functions) that have no class to inject by.

export const FIRMWARE_LOGGER = Symbol('FIRMWARE_LOGGER');
export const FIRMWARE_LIBRARY_LOGGER = Symbol('FIRMWARE_LIBRARY_LOGGER');
export const FIRMWARE_JOB_LOGGER = Symbol('FIRMWARE_JOB_LOGGER');
export const FIRMWARE_SCHEDULER_LOGGER = Symbol('FIRMWARE_SCHEDULER_LOGGER');
export const FIRMWARE_FILE_OPERATIONS = Symbol('FIRMWARE_FILE_OPERATIONS');
export const FIRMWARE_JOB_WORKER_SETTINGS = Symbol(
    'FIRMWARE_JOB_WORKER_SETTINGS'
);
export const FIRMWARE_SCHEDULER_STORE_SETTINGS = Symbol(
    'FIRMWARE_SCHEDULER_STORE_SETTINGS'
);
/** The function the job worker runs each queued unit through. */
export const FIRMWARE_UNIT_PROCESSOR = Symbol('FIRMWARE_UNIT_PROCESSOR');
/** The function the scheduler starts each weekly auto-update pass with. */
export const FIRMWARE_AUTO_UPDATE_RUNNER = Symbol(
    'FIRMWARE_AUTO_UPDATE_RUNNER'
);
