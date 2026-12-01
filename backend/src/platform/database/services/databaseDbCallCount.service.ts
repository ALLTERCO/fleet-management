// Entry points for the per-work database call count; the tally lives in DatabaseCallCount.

import {databaseCallCount} from './ports/callCount.slot';

import type {CountedDbCalls} from './databaseCallCount.service';

export type {CountedDbCalls};

export function countDbCalls<T>(
    body: () => Promise<T>
): Promise<CountedDbCalls<T>> {
    return databaseCallCount().count(body);
}

export function noteDbCall(): void {
    databaseCallCount().note();
}
