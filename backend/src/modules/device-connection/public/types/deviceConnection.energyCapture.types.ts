// Own shapes for the energy-capture port, so no other module's file is needed

// One (component, field, value) reading taken from a frame.
export interface EnergyRowInput {
    componentKey: string;
    fieldName: string;
    deviceId: number;
    organizationId?: string;
    // Cache key and handle for the parent's component config; empty ok for tier-2 tests
    shellyId: string;
    value: number;
    lastValue: unknown;
    ts: number;
}

// Latest freq (Hz) and voltage (V) from merged status, so partial frames still resolve
export interface DomainSignals {
    freq?: number;
    voltage?: number;
}

// Parent's component config (Shelly.GetConfig); null if not yet known, next frame retries
export type ComponentConfigResolver = (
    shellyId: string,
    componentKey: string
) => unknown | null;

// Latest freq/voltage from merged status, drives AC/DC detection; null if unknown
export type ComponentSignalResolver = (
    shellyId: string,
    componentKey: string
) => DomainSignals | null;

// Fired once per stored row with its resolved (component, tag, domain).
export type ResolvedRowObserver = (row: {
    shellyId: string;
    componentKey: string;
    tag: string;
    domain: string;
}) => void;

// Where a row is stored, as the regex resolver names it
interface ResolvedEnergyRow {
    tag: string;
    domain: string;
    phase: string;
    channel: number;
    isDelta: boolean;
    scale: number;
}

// Regex-resolver vs classifier comparison outcomes that capture reports
type ClassifierParityOutcome =
    | 'both_null'
    | 'v2_only'
    | 'legacy_only'
    | 'match'
    | 'mismatch';

// Receives one parity outcome per row while regex resolver and classifier run together
interface ClassifierParitySink {
    record(outcome: ClassifierParityOutcome): void;
}

// Passed with each row: own resolvers, observer, parity sink and voltage floor
export interface EnergyCaptureRowDeps {
    onRowResolved: ResolvedRowObserver;
    legacyResolve: (input: EnergyRowInput) => ResolvedEnergyRow | null;
    parity: ClassifierParitySink;
    componentConfigResolver: ComponentConfigResolver;
    componentSignalResolver: ComponentSignalResolver;
    acMinVoltage: number;
}
