import type {OperateCaller} from './ai/types.js';

export interface ElicitationResult {
    action: 'accept' | 'decline' | 'cancel';
    content?: Record<string, unknown>;
}

/** Who opened a session; only the same principal may use or answer it. */
export type ElicitationOwner = OperateCaller;

/** A request that a later `notifications/cancelled` can stop. */
export interface TrackedCall {
    signal: AbortSignal;
    release(): Promise<void>;
}
