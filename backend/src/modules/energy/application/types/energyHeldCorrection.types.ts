// Retention runs in the database, so the correction window reaches it via stats_retention

export type HeldCorrectionDbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;
