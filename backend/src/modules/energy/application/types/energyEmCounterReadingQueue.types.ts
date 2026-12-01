export interface EmCounterReadingQueueOptions {
    /** Readings held while the database fails; the meter cannot resend a past counter. */
    maxRows: number;
    /** Readings lost because memory was full, oldest first. */
    onDropped: (rows: number) => void;
    /** A reading skipped for its meter clock; `warn` is rate-limited per device. */
    onClockSkew: (event: {
        deviceId: number;
        skewS: number;
        warn: boolean;
    }) => void;
}
