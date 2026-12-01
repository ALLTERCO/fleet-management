// Raw database caller and the stats row it returns, shared by repositories and reports

/** Raw DB function caller (PostgresProvider.callMethod). */
export type DbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows: unknown[]} | null | undefined>;

export interface EnergyStatsRow {
    bucket: string;
    device: number;
    tag: string;
    /** Electrical domain the row was read from (ac_mains / dc_battery / …). */
    domain?: string;
    agg_value: number;
    /** Set only by by-phase queries; loose for 'z' / no-phase rows. */
    phase?: string;
}
