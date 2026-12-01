export interface ClassifierMode {
    version: 'v1' | 'v2';
    parallelWrite: boolean;
}

export interface ParitySink {
    record(
        outcome: 'both_null' | 'v2_only' | 'legacy_only' | 'match' | 'mismatch'
    ): void;
}
