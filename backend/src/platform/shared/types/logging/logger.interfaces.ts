/** The log calls modules make; `getLogger` in `./logger` gives one. End a call with `{err}` to log an error. */
export interface Logger {
    /** Logs a detail useful only when debugging. */
    debug(message: string, ...args: unknown[]): void;
    /** Logs a routine event. */
    info(message: string, ...args: unknown[]): void;
    /** Logs an unexpected but handled event. */
    warn(message: string, ...args: unknown[]): void;
    /** Logs a failure. */
    error(message: string, ...args: unknown[]): void;
}
