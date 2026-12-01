import {
    type FleetMapAlertSnapshot,
    type FleetMapEnergySnapshot,
    type FleetMapSignalSnapshot
} from '@contracts/fleetMap';

import type {AlertSeverity} from '@contracts/alert';

export type Snapshot =
    | FleetMapEnergySnapshot
    | FleetMapSignalSnapshot
    | FleetMapAlertSnapshot;

export interface CacheEntry<T extends Snapshot> {
    value: T;
    expiresAt: number;
}

export interface OpenAlertBucket {
    count: number;
    top: AlertSeverity | null;
    oldest: string | null;
}
