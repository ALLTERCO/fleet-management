/** Why a call reads no kept answer; a bounded label of fm_energy_query_cache_total{outcome="skipped"}. */
export type EnergyCacheSkip =
    | 'projected_samples'
    | 'injected_readers'
    | 'no_org'
    | 'cross_org'
    | 'priced'
    | 'no_energy_tag'
    | 'raw_bucket'
    | 'ttl_off'
    | 'untracked'
    | 'open_window';

export interface KeepableWindow {
    organizationId: string;
    to: Date;
    /** Whether no queued or open work can still change the window; read on a miss only. */
    settled: () => Promise<boolean>;
}
