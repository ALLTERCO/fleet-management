import type {DbWorkPriority} from '../services/databaseWorkPriority.service';

// One database call, split into the parts a load run must tell apart:
// waiting for the priority gate, waiting for a pg connection, the round
// trip, the waits for the event loop after each handover, the hop back to
// the caller, and how long the connection was held.

// The call path: a stored procedure ('procedure') or plain SQL ('sql'). Both
// draw from the one shared pool.
export type DbCallPath = 'procedure' | 'sql';

export type DbCallPhase =
    | 'gate_wait'
    | 'checkout_wait'
    | 'query'
    | 'resume_delay'
    | 'result_handling'
    | 'hold';

export type DbCallPhases = Partial<Record<DbCallPhase, number>>;

export type DbCallMark =
    | 'gateDoneAt'
    | 'gateResumedAt'
    | 'checkoutDoneAt'
    | 'checkoutResumedAt'
    | 'resultAt'
    | 'repliedAt'
    | 'releasedAt';

// Times are performance.now() milliseconds. A *DoneAt or resultAt mark is
// taken in the tick that hands the permit, connection or reply over; the
// matching *ResumedAt or repliedAt mark when the waiting code runs again.
export interface DbCallTiming {
    readonly method: string;
    readonly priority: DbWorkPriority;
    readonly path: DbCallPath;
    readonly startedAt: number;
    claimed: boolean;
    checkoutFailed: boolean;
    // A connection is handed over and not yet back.
    holding?: boolean;
    gateDoneAt?: number;
    gateResumedAt?: number;
    checkoutDoneAt?: number;
    checkoutResumedAt?: number;
    resultAt?: number;
    repliedAt?: number;
    releasedAt?: number;
}

export interface DbCallIdentity {
    method: string;
    priority: DbWorkPriority;
    path: DbCallPath;
}

export type DbHoldListener = (timing: DbCallTiming, holding: boolean) => void;
