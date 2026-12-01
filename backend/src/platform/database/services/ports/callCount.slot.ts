// The slot behind the database call counter; the Nest provider is the same instance.

import {DatabaseCallCountFactory} from '../databaseCallCountFactory.service';

import type {DatabaseCallCount} from '../databaseCallCount.service';

const slot: {instance?: DatabaseCallCount} = {};

/** The database call counter; created on first use so callers before boot and tests still work. */
export function databaseCallCount(): DatabaseCallCount {
    slot.instance ??= DatabaseCallCountFactory.create();
    return slot.instance;
}
