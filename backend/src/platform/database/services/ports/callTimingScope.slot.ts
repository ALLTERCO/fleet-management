// The slot behind the call timing scope; the Nest provider is the same instance.

import {DatabaseCallTimingScopeFactory} from '../databaseCallTimingScopeFactory.service';

import type {DatabaseCallTimingScope} from '../databaseCallTimingScope.service';

const slot: {instance?: DatabaseCallTimingScope} = {};

/** The call timing scope; created on first use so callers before boot and tests still work. */
export function databaseCallTimingScope(): DatabaseCallTimingScope {
    slot.instance ??= DatabaseCallTimingScopeFactory.create();
    return slot.instance;
}
