import {AsyncLocalStorage} from 'node:async_hooks';
import {format} from 'node:util';

import {tuning} from '../config/tuning';
import {
    redactSecretsForLog,
    redactSecretsInText
} from '../config/utils/configRedact.util';
import {
    currentLogScope,
    isTenantSafeLine,
    runInLogScope,
    tenantOfScope
} from './services/logScope';
import {isPlainObject} from './utils/isPlainObject';

import type {AppenderModule, LoggingEvent} from 'log4js';
import type {ConsoleLogLine} from './types/consoleLogLine';

function getLogColor(level: string): string {
    switch (level) {
        case 'ERROR':
            return 'red';
        case 'WARN':
            return 'yellow';
        case 'INFO':
            return 'green';
        case 'DEBUG':
            return 'lightblue';
        case 'FATAL':
            return 'purple';
        case 'MARK':
            return 'grey';
        default:
            return 'white';
    }
}

/** Where flushed lines go. The app connects it at start, so this appender,
 *  which config loads first, imports no app module. */
export interface ConsoleLogSink {
    emitLocal(batch: ConsoleLogLine[]): Promise<void>;
    publishToPeers(batch: ConsoleLogLine[]): void;
    countDrops(kind: LineKind, count: number): void;
}

let sink: ConsoleLogSink | undefined;

export function connectConsoleLogSink(next: ConsoleLogSink | undefined): void {
    sink = next;
}

const logBuffer: ConsoleLogLine[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
// Lines made by the delivery itself are not logged again, or each flush would
// write the next one. Marked by async context so other code's lines are kept.
const delivering = new AsyncLocalStorage<true>();
// Flushes are delivered one after another, so lines keep their logged order.
let delivery: Promise<void> = Promise.resolve();
/** Reported once per flush, never per drop: a report per drop is itself a log
 *  line that lands back in this buffer. */
let droppedSinceFlush = 0;
// Drops by kind since the last flush, for the drop metric.
const droppedPerKind = new Map<LineKind, number>();
export type LineKind = 'safe' | 'detail' | 'platform';

function kindOf(line: ConsoleLogLine): LineKind {
    if (line.tenantSafe) return 'safe';
    return line.tenantId === undefined ? 'platform' : 'detail';
}
// Drops per tenant ('' for none), told to that tenant once per flush. Its keys
// are tenants seen in one flush window, capped like the buffer.
const droppedPerTenant = new Map<string, number>();
// Lines in the buffer per tenant and kind, so neither one noisy tenant nor a
// burst of one kind pushes the others out of the shared buffer.
const bufferedPerBucket = new Map<string, number>();

function bucketOf(line: ConsoleLogLine): string {
    return `${line.tenantId ?? ''}\u0000${line.tenantSafe ? 'safe' : 'detail'}`;
}

function countBuffered(line: ConsoleLogLine, by: 1 | -1): void {
    const key = bucketOf(line);
    const next = (bufferedPerBucket.get(key) ?? 0) + by;
    if (next > 0) bufferedPerBucket.set(key, next);
    else bufferedPerBucket.delete(key);
}

function countDrop(line: ConsoleLogLine): void {
    droppedSinceFlush += 1;
    const kind = kindOf(line);
    droppedPerKind.set(kind, (droppedPerKind.get(kind) ?? 0) + 1);
    const key = line.tenantId ?? '';
    if (
        droppedPerTenant.has(key) ||
        droppedPerTenant.size < tuning.ws.streamMaxlen
    ) {
        droppedPerTenant.set(key, (droppedPerTenant.get(key) ?? 0) + 1);
    }
}

// A tenant-safe notice per tenant that lost lines: a count, nothing else.
function dropNotices(at: string): ConsoleLogLine[] {
    const notices: ConsoleLogLine[] = [];
    for (const [tenantId, count] of droppedPerTenant) {
        if (tenantId === '') continue;
        notices.push({
            coloredPart: `${at} - WARN`,
            log: `event:[log_lines_dropped] count:[${count}]`,
            color: getLogColor('WARN'),
            category: 'websocket-appender',
            tenantId,
            tenantSafe: true
        });
    }
    droppedPerTenant.clear();
    return notices;
}

function deliverBatch(
    batch: ConsoleLogLine[],
    drops: ReadonlyMap<LineKind, number>
): Promise<void> {
    const target = sink;
    // A process without the app (a CLI) has no listener to deliver to.
    if (!target) return Promise.resolve();
    return delivering.run(true, () =>
        // A flush timer inherits the scope of the call that armed it, which
        // can still be running; delivery belongs to no tenant.
        runInLogScope(null, async () => {
            for (const [kind, count] of drops) {
                target.countDrops(kind, count);
            }
            // Peers get it without the local sockets ever waiting on Redis.
            target.publishToPeers(batch);
            await target.emitLocal(batch);
        })
    );
}

/** Lines another process flushed: routed to this process's listeners only. */
export function deliverPeerBatch(batch: ConsoleLogLine[]): Promise<void> {
    const target = sink;
    if (batch.length === 0 || !target) return Promise.resolve();
    return delivering.run(true, () =>
        runInLogScope(null, () => target.emitLocal(batch))
    );
}

function flushLogs() {
    flushTimer = null;
    if (logBuffer.length === 0 && droppedSinceFlush === 0) return;
    const batch = logBuffer.splice(0);
    bufferedPerBucket.clear();
    if (droppedSinceFlush > 0) {
        const at = new Date().toISOString();
        batch.push({
            coloredPart: `${at} - WARN`,
            log:
                `websocket log buffer full: dropped ${droppedSinceFlush} ` +
                `lines (cap ${tuning.ws.streamMaxlen}). stdout has them all.`,
            color: getLogColor('WARN'),
            category: 'websocket-appender'
        });
        batch.push(...dropNotices(at));
        droppedSinceFlush = 0;
    }
    const drops = new Map(droppedPerKind);
    droppedPerKind.clear();
    delivery = delivery
        .then(() => deliverBatch(batch, drops))
        // Silent on purpose: this IS the log appender; routing the
        // failure through log4js would recurse back into us.
        .catch(() => {});
}

// A key named like a secret is masked in an object argument. Secrets written
// inside text are masked once, on the whole line, by redactSecretsInText.
function maskSecrets(arg: unknown): unknown {
    if (!Array.isArray(arg) && !isPlainObject(arg)) return arg;
    try {
        return redactSecretsForLog(arg);
    } catch {
        return '[unserializable]';
    }
}

// CWE-117 and CWE-150: a value must not end the line, start another, or carry
// terminal control codes into an export or a pasted terminal.
function isControlCode(code: number): boolean {
    return (
        (code < 32 && code !== 9) ||
        code === 127 ||
        code === 0x85 ||
        code === 0x2028 ||
        code === 0x2029
    );
}

// One native scan finds every candidate (all control codes, line and paragraph
// separators), so a clean line is read once and the callback runs only on hits.
const CONTROL_CANDIDATE = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

function encodeControlCode(char: string): string {
    const code = char.charCodeAt(0);
    if (!isControlCode(code)) return char;
    if (code === 13) return '\\r';
    if (code === 10) return '\\n';
    return `\\u${code.toString(16).padStart(4, '0')}`;
}

function encodeControlChars(text: string): string {
    return text.replace(CONTROL_CANDIDATE, encodeControlCode);
}

// A secret cut by the size cap must still be seen whole, so the masking reads a
// little past the cap. That also bounds the work whatever the line length.
const REDACT_OVERSCAN = 256;

// Only the part the cap can show is encoded and masked; the rest is only
// measured, so the work does not grow with a line that will be cut anyway.
// The marker says how much was cut, in characters of the encoded line.
function boundedMaskedLine(message: string): string {
    const max = tuning.ws.debugLogMaxBytes;
    const window = message.slice(0, max + REDACT_OVERSCAN);
    const encoded = encodeControlChars(window);
    const total =
        encoded.length +
        (message.length > window.length
            ? encodeControlChars(message.slice(window.length)).length
            : 0);
    if (total <= max) return redactSecretsInText(encoded);
    const head = redactSecretsInText(encoded.slice(0, max + REDACT_OVERSCAN));
    return `${head.slice(0, max)}…[truncated ${total - max}b]`;
}

/** The one place a log line is made, so tenant, masking and encoding apply to all. */
export function buildLogEntry(loggingEvent: LoggingEvent): ConsoleLogLine {
    const message = format(...loggingEvent.data.map(maskSecrets));
    const scope = currentLogScope();
    const tenantSafe = isTenantSafeLine();
    return {
        coloredPart: `${loggingEvent.startTime.toISOString()} - ${loggingEvent.level.levelStr}`,
        log: boundedMaskedLine(message),
        color: getLogColor(loggingEvent.level.levelStr),
        category: encodeControlChars(loggingEvent.categoryName),
        tenantId: tenantOfScope(scope),
        tenantSafe,
        // A safe line names its device so a device-limited reader can get it.
        deviceId: tenantSafe ? scope?.deviceId : undefined
    };
}

function websocketAppender(): (loggingEvent: LoggingEvent) => void {
    // No tenant may hold more than half the buffer, split evenly between its
    // safe and its detail lines; the rest stays for others.
    const bucketCap = Math.max(1, Math.floor(tuning.ws.streamMaxlen / 4));
    return (loggingEvent: LoggingEvent) => {
        if (delivering.getStore()) return;
        const entry = buildLogEntry(loggingEvent);
        // Buffered no longer than the session stream keeps (SessionEventStream.ts),
        // so no second number. stdout and logging.audit_log are the durable record.
        if ((bufferedPerBucket.get(bucketOf(entry)) ?? 0) >= bucketCap) {
            countDrop(entry);
            return;
        }
        while (logBuffer.length >= tuning.ws.streamMaxlen) {
            const dropped = logBuffer.shift();
            if (dropped) {
                countBuffered(dropped, -1);
                countDrop(dropped);
            }
        }
        logBuffer.push(entry);
        countBuffered(entry, 1);
        if (!flushTimer) {
            flushTimer = setTimeout(flushLogs, tuning.ws.logFlushMs);
        }
    };
}

const appender: AppenderModule = {
    configure: () => websocketAppender()
};

export default appender;
