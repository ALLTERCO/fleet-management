// The slot behind the database work priority tracker; the Nest provider is the same instance.

import {DatabaseWorkPriorityFactory} from '../databaseWorkPriorityFactory.service';

import type {DatabaseWorkPriority} from '../databaseWorkPriority.service';

const slot: {instance?: DatabaseWorkPriority} = {};

/** The database work priority tracker; created on first use so callers before boot and tests still work. */
export function databaseWorkPriority(): DatabaseWorkPriority {
    slot.instance ??= DatabaseWorkPriorityFactory.create();
    return slot.instance;
}
