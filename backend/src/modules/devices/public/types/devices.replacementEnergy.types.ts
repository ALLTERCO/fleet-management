// Energy tag and domain names devices speaks (heuristics, BTHome spec, device
// replacement). This is their one definition; energy's public types derive
// EnergyTag and EnergyDomain from here, so devices never imports energy.

// Tag names match what's currently written to device_em.stats by the
// legacy regex path — renaming requires a backfill migration of every
// existing row. Closed enum.
export type DevicesReplacementEnergyTag =
    | 'power'
    | 'apparent_power'
    | 'reactive_power'
    | 'voltage'
    | 'current'
    | 'frequency'
    | 'power_factor'
    | 'total_power'
    | 'total_apparent_power'
    | 'total_current'
    | 'neutral_current'
    | 'total_act_energy'
    | 'total_act_ret_energy'
    | 'percentage'
    | 'temperature_c'
    | 'temperature_f'
    | 'volume_l'
    | 'volume_m3'
    | 'volume_returned_m3'
    | 'volume_storage_l'
    | 'volume_flow_m3h'
    | 'thermal_energy_kwh'
    // Battery-monitor (bm) telemetry — all domain dc_battery. soc/soh are %,
    // cycles a count, charge_ah/discharge_ah cumulative Amp-hour counters.
    | 'soc'
    | 'soh'
    | 'cycles'
    | 'charge_ah'
    | 'discharge_ah';

export type DevicesReplacementEnergyDomain =
    | 'ac_mains'
    | 'dc_pv'
    | 'dc_battery'
    | 'dc_bus'
    | 'thermal'
    | 'gas'
    | 'unspecified';

// A cached device snapshot. `online` is deliberately absent: enumeration uses
// whatever status is cached, so a wireable point can be listed even while the
// device is briefly offline. `config` carries the Shelly.GetConfig entries
// (keyed by componentKey) needed to classify value-only components.
export interface DevicesMeasurementPointSource {
    status: Record<string, unknown> | null | undefined;
    config?: Record<string, unknown> | null;
}

// One measurement point a device snapshot exposes. This is its one
// definition; energy's MeasurementPointFact derives from it.
export interface DevicesMeasurementPointFact {
    componentKey: string;
    channel: number;
    phase: 'a' | 'b' | 'c' | 'z';
    tag: DevicesReplacementEnergyTag;
    electricalDomain: DevicesReplacementEnergyDomain;
    sampleValue: number;
}
