import log4js from 'log4js';

import type {RequestHandler} from 'express';
import type {Logger} from '../../types/logging/logger.interfaces';

/** Fields a log call may end with; `err` is written after the message. */
export interface LogFields {
    readonly err?: unknown;
    readonly [field: string]: unknown;
}

/** The logging setup the platform config holds. */
export type LoggingConfig = log4js.Configuration;

/** Options for the HTTP access log. */
export type AccessLogOptions = Parameters<typeof log4js.connectLogger>[1];

/** A category's logger as the platform gives it: the module `Logger` plus the rarer levels. */
export interface CategoryLogger extends Logger {
    /** Logs a failure the process may not survive. */
    fatal(message: string, ...args: unknown[]): void;
    /** Logs a milestone written whatever the level. */
    mark(message: string, ...args: unknown[]): void;
    /** Whether debug lines are written, to skip building costly ones. */
    isDebugEnabled(): boolean;
}

type Level = 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'mark';

function isLogFields(value: unknown): value is LogFields {
    if (typeof value !== 'object' || value === null) return false;
    return Object.getPrototypeOf(value) === Object.prototype && 'err' in value;
}

// `'msg', a, {err}` is written as `'msg: %s', a, err`, the line the call wrote before fields.
function formatArgs(message: string, args: unknown[]): [string, ...unknown[]] {
    const last = args.at(-1);
    if (!isLogFields(last)) return [message, ...args];
    const {err, ...context} = last;
    const rest = args.slice(0, -1);
    const tail = Object.keys(context).length > 0 ? [context] : [];
    return [`${message}: %s`, ...rest, err, ...tail];
}

class Log4jsLogger implements CategoryLogger {
    public constructor(private readonly target: log4js.Logger) {}

    public debug(message: string, ...args: unknown[]): void {
        this.write('debug', message, args);
    }

    public info(message: string, ...args: unknown[]): void {
        this.write('info', message, args);
    }

    public warn(message: string, ...args: unknown[]): void {
        this.write('warn', message, args);
    }

    public error(message: string, ...args: unknown[]): void {
        this.write('error', message, args);
    }

    public fatal(message: string, ...args: unknown[]): void {
        this.write('fatal', message, args);
    }

    public mark(message: string, ...args: unknown[]): void {
        this.write('mark', message, args);
    }

    public isDebugEnabled(): boolean {
        return this.target.isDebugEnabled();
    }

    private write(level: Level, message: string, args: unknown[]): void {
        this.target[level](...formatArgs(message, args));
    }
}

/** A logger for one category; the category names the source in every line. */
export function getLogger(category?: string): CategoryLogger {
    return new Log4jsLogger(log4js.getLogger(category));
}

/** The level a category writes from, for example `INFO`. */
export function categoryLevel(category: string): string {
    return log4js.getLogger(category).level.toString();
}

/** Changes the level a category writes from, while the process runs. */
export function setCategoryLevel(category: string, level: string): void {
    log4js.getLogger(category).level = level;
}

/** Applies the logging setup; call once per process before the first line. */
export function configureLogging(config: LoggingConfig): void {
    log4js.configure(config);
}

/** Express middleware that writes one access line per request to `category`. */
export function httpAccessLogger(
    category: string,
    options: AccessLogOptions
): RequestHandler {
    return log4js.connectLogger(log4js.getLogger(category), options);
}
