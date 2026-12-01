// Capture contract: counter-reading batches, the row a frame feeds, resolvers and observer

import type {EmCounterReadingBatch as DeviceConnectionEmCounterReadingBatch} from '@modules/device-connection/public/types/deviceConnection.energyLiveQueues.types';

// Column-wise em counter readings: the batch device-connection's live queues port carries.
export type EmCounterReadingBatch = DeviceConnectionEmCounterReadingBatch;

// Latest freq (Hz) and voltage (V) from merged status, so a partial frame still resolves
export interface DomainSignals {
    freq?: number;
    voltage?: number;
}

export interface EnergyRowInput {
    componentKey: string;
    fieldName: string;
    deviceId: number;
    organizationId?: string;
    // Cache key and handle for the parent device's component config; empty ok in tier 2 tests
    shellyId: string;
    value: number;
    lastValue: unknown;
    ts: number;
}

// Parent device's component config (Shelly.GetConfig); null until known, retried
export type ComponentConfigResolver = (
    shellyId: string,
    componentKey: string
) => unknown | null;

// Latest freq/voltage from merged status for AC/DC detection; null if device unknown
export type ComponentSignalResolver = (
    shellyId: string,
    componentKey: string
) => DomainSignals | null;

// Fired per stored row so the caller can meter domains and trace DC; injected, no globals
export type ResolvedRowObserver = (row: {
    shellyId: string;
    componentKey: string;
    tag: string;
    domain: string;
}) => void;
