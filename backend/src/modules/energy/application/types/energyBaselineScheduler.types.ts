export interface BaselineTickDeps {
    now: number;
    clock?: () => number;
    listOrganizations: () => Promise<readonly string[]>;
    listDevices: (
        organizationId: string,
        timezone: string,
        now: number
    ) => Promise<readonly number[]>;
    resolveTimezone: (organizationId: string) => Promise<string>;
    lastComputedAt: (
        organizationId: string,
        devices: readonly number[]
    ) => Promise<readonly DeviceBaselineStatus[]>;
    processBatch: (
        organizationId: string,
        devices: readonly number[],
        timezone: string
    ) => Promise<number>;
    deviceBatchSize: number;
    maxTickDurationMs: number;
    minRecomputeIntervalMs: number;
    runFromHour: number;
    runToHour: number;
}

export interface DeviceBaselineStatus {
    device: number;
    computedAtMs: number | null;
}
