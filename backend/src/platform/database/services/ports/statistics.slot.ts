// The slot behind the statistics refresher; the Nest provider is the same instance.

import {DatabaseStatisticsFactory} from '../databaseStatisticsFactory.service';

import type {DatabaseStatistics} from '../databaseStatistics.service';

const slot: {instance?: DatabaseStatistics} = {};

/** The statistics refresher; created on first use so callers before boot and tests still work. */
export function databaseStatistics(): DatabaseStatistics {
    slot.instance ??= DatabaseStatisticsFactory.create();
    return slot.instance;
}
