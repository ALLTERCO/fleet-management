// Plain-function entry for the bulk paths that cannot take the provider by constructor yet.
import {databaseStatistics} from './ports/statistics.slot';

/** Call once at the end of a bulk path, after the rows are committed. */
export function analyzeAfterBulkLoad(
    ...args: Parameters<
        ReturnType<typeof databaseStatistics>['analyzeAfterBulkLoad']
    >
): Promise<void> {
    return databaseStatistics().analyzeAfterBulkLoad(...args);
}

/** Boot: a restored database has rows but no statistics. */
export function analyzeMissingStatistics(
    ...args: Parameters<ReturnType<typeof databaseStatistics>['analyzeMissing']>
): Promise<void> {
    return databaseStatistics().analyzeMissing(...args);
}
