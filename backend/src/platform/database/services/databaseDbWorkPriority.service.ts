// Entry points for the database work priority; the scopes live in DatabaseWorkPriority.

import {databaseWorkPriority} from './ports/workPriority.slot';

import type {DbWorkPriority} from './databaseWorkPriority.service';

export type {DbWorkPriority};

export function runAsForegroundDbWork<T>(body: () => Promise<T>): Promise<T> {
    return databaseWorkPriority().runAsForeground(body);
}

export function runAsBackgroundDbWork<T>(body: () => Promise<T>): Promise<T> {
    return databaseWorkPriority().runAsBackground(body);
}

export function joinDbWork<T>(work: Promise<T>): Promise<T> {
    return databaseWorkPriority().join(work);
}

export function currentDbWorkPriority(): DbWorkPriority {
    return databaseWorkPriority().current();
}

export function runAsDbWorkload<T>(
    workload: string,
    body: () => Promise<T>
): Promise<T> {
    return databaseWorkPriority().runAsWorkload(workload, body);
}

export function currentDbWorkload(): string | undefined {
    return databaseWorkPriority().currentWorkload();
}
