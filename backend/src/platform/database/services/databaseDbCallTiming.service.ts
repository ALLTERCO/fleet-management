import path from 'node:path';
import {getCallSites} from 'node:util';

import {databaseCallTimingScope} from './ports/callTimingScope.slot';

import type {
    DbCallIdentity,
    DbCallMark,
    DbCallPath,
    DbCallPhase,
    DbCallPhases,
    DbCallTiming,
    DbHoldListener
} from '../types/databaseCallTiming.types';

export type {
    DbCallIdentity,
    DbCallPath,
    DbCallPhase,
    DbCallPhases,
    DbCallTiming,
    DbHoldListener
};
export const DB_CALL_PHASES: readonly DbCallPhase[] = [
    'gate_wait',
    'checkout_wait',
    'query',
    'resume_delay',
    'result_handling',
    'hold'
];

export function newDbCallTiming(identity: DbCallIdentity): DbCallTiming {
    return {
        ...identity,
        startedAt: performance.now(),
        claimed: false,
        checkoutFailed: false
    };
}

export function onDbHoldChange(listener: DbHoldListener | undefined): void {
    databaseCallTimingScope().onHoldChange(listener);
}

export function markDbCall(
    timing: DbCallTiming | undefined,
    mark: DbCallMark
): void {
    databaseCallTimingScope().mark(timing, mark);
}

// A failed checkout has no round trip; only its waits are real.
export function markCheckoutFailed(timing: DbCallTiming | undefined): void {
    databaseCallTimingScope().markCheckoutFailed(timing);
}

// The first reaction to the driver's promise, just before the caller's own
// continuation.
export function markReply<T>(
    reply: Promise<T>,
    timing: DbCallTiming | undefined
): Promise<T> {
    if (!timing) return reply;
    return reply.finally(() => markDbCall(timing, 'repliedAt'));
}

type DbReplyCallback<R> = (error: Error | null | undefined, result: R) => void;

// The query surface shared by pg's Pool and Client.
export interface DbQueryTarget<R> {
    query(sql: string, values?: unknown[]): Promise<R>;
    query(
        sql: string,
        values: unknown[] | undefined,
        callback: DbReplyCallback<R>
    ): void;
}

// pg runs a query callback in the tick it reads the reply; a promise
// reaction may wait behind other queued work, so timing uses the callback.
export function sendDbQuery<R>(
    target: DbQueryTarget<R>,
    sql: string,
    values: unknown[] | undefined,
    timing: DbCallTiming | undefined
): Promise<R> {
    if (!timing) return target.query(sql, values);
    const reply = new Promise<R>((resolve, reject) => {
        target.query(sql, values, (error, result) => {
            markDbCall(timing, 'resultAt');
            if (error) reject(error);
            else resolve(result);
        });
    });
    return markReply(reply, timing);
}

// A pool checkout started in the body records its waits on the timing.
export function runWithDbCallTiming<T>(
    timing: DbCallTiming | undefined,
    body: () => Promise<T>
): Promise<T> {
    return databaseCallTimingScope().run(timing, body);
}

// Only the first checkout in the scope owns the timing.
export function claimDbCallTiming(): DbCallTiming | undefined {
    return databaseCallTimingScope().claim();
}

function gap(from: number | undefined, to: number | undefined): number {
    return from !== undefined && to !== undefined ? to - from : 0;
}

// Back to back from start to finish; only hold overlaps the others. A mark
// a path does not take falls back to the one before it.
export function dbCallPhases(
    timing: DbCallTiming,
    finishedAt: number
): DbCallPhases {
    const {startedAt, gateDoneAt, gateResumedAt, checkoutDoneAt} = timing;
    const {checkoutResumedAt, resultAt, repliedAt, releasedAt} = timing;
    const phases: DbCallPhases = {};
    if (gateDoneAt !== undefined) phases.gate_wait = gateDoneAt - startedAt;
    if (gateDoneAt !== undefined && checkoutDoneAt !== undefined) {
        phases.checkout_wait = checkoutDoneAt - (gateResumedAt ?? gateDoneAt);
    }
    if (timing.checkoutFailed) return phases;
    if (repliedAt !== undefined) {
        const sentAt = checkoutResumedAt ?? checkoutDoneAt ?? startedAt;
        phases.query = (resultAt ?? repliedAt) - sentAt;
        phases.result_handling = finishedAt - repliedAt;
    }
    const resumed = [gateResumedAt, checkoutResumedAt, resultAt];
    if (resumed.some((mark) => mark !== undefined)) {
        phases.resume_delay =
            gap(gateDoneAt, gateResumedAt) +
            gap(checkoutDoneAt, checkoutResumedAt) +
            gap(resultAt, repliedAt);
    }
    if (checkoutDoneAt !== undefined && releasedAt !== undefined) {
        phases.hold = releasedAt - checkoutDoneAt;
    }
    return phases;
}

// Files of the database layer itself; the label names the code above them.
const DB_LAYER_FILES: ReadonlySet<string> = new Set([
    'databaseDbCallTiming.service',
    'dbCallMetrics',
    'PostgresProvider',
    'databasePostgresStoredProcedureBridge.service',
    'databasePostgresPriorityPool.service',
    'databasePostgresTransactionScope.service',
    'databasePostgresTxEntry.service',
    'databasePostgresTx.service'
]);
// A repository function named queryRows only forwards to the database layer.
const FORWARDING_FUNCTIONS: ReadonlySet<string> = new Set(['queryRows']);
const CALL_SITE_FRAMES = 10;

function scriptStem(scriptName: string): string {
    return path.basename(scriptName, path.extname(scriptName));
}

// A short static name for the code that issued the call: file and function,
// or file and line when the function has no name.
export function dbCallSiteLabel(): string {
    for (const site of getCallSites(CALL_SITE_FRAMES)) {
        if (!site.scriptName || site.scriptName.startsWith('node:')) continue;
        const file = scriptStem(site.scriptName);
        if (DB_LAYER_FILES.has(file)) continue;
        if (FORWARDING_FUNCTIONS.has(site.functionName)) continue;
        return site.functionName
            ? `${file}.${site.functionName}`
            : `${file}:${site.lineNumber}`;
    }
    return 'unknown';
}
