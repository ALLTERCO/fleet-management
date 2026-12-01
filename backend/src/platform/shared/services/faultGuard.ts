import {Injectable} from '@nestjs/common';

import {incrementCounter} from '../../observability/services/counters';
import {getLogger} from './logging/logger';
import {readyFaultGuard} from './ports/faultGuard.slot';

import type {EventEmitter} from 'node:events';

const PEER_LOG_INTERVAL_MS = 60_000;

/** What callers may ask of the fault guard; FaultGuard implements it. */
export interface FaultGuardPort {
    reportContainedFault(source: string, err: unknown): void;
    reportHandledPeerError(source: string, err: unknown): void;
    runContained(source: string, fn: () => void | Promise<void>): void;
    safeInterval(
        source: string,
        ms: number,
        fn: () => void | Promise<void>
    ): NodeJS.Timeout;
    guardListener<A extends unknown[]>(
        source: string,
        fn: (...args: A) => void
    ): (...args: A) => void;
    captureStreamError(stream: EventEmitter, source: string): () => void;
}

// Two different things reach these helpers, and they must be treated
// differently.
@Injectable()
export class FaultGuard implements FaultGuardPort {
    private readonly logger = getLogger('fault');
    // Per-source time of the last visible peer-error warn.
    private readonly peerLogLastAt = new Map<string, number>();

    // reportContainedFault: an UNEXPECTED fault in our own code (a throw inside a
    // timer, a callback that should never fail). This is a bug. Log it loud and
    // count fm_contained_faults_total so ops can alert and we fix the root cause. Keep
    // this channel clean — if it moves, something is genuinely wrong.
    reportContainedFault(source: string, err: unknown): void {
        this.logger.error(
            'contained fault [%s]: %s',
            source,
            err instanceof Error ? (err.stack ?? err.message) : String(err)
        );
        incrementCounter('contained_faults');
    }

    // reportHandledPeerError: an EXPECTED event caused by the outside world (a peer
    // resets the TCP connection, a device sends a malformed frame, a client
    // disconnects mid-response). Not our bug, and it cannot be "fixed" — it is the
    // normal cost of networking. Count fm_peer_errors_total for the true rate, and surface
    // a visible warn per source so a misbehaving device is findable — but throttled
    // so a flapping peer cannot flood stdout (same shape as the pg pool idle log).
    reportHandledPeerError(source: string, err: unknown): void {
        incrementCounter('peer_errors');
        const message = err instanceof Error ? err.message : String(err);
        const now = Date.now();
        if (
            now - (this.peerLogLastAt.get(source) ?? 0) >=
            PEER_LOG_INTERVAL_MS
        ) {
            this.peerLogLastAt.set(source, now);
            this.logger.warn('handled peer error [%s]: %s', source, message);
        } else {
            this.logger.debug('handled peer error [%s]: %s', source, message);
        }
    }

    // Run fn now, containing a sync throw or a rejected async return as a fault.
    runContained(source: string, fn: () => void | Promise<void>): void {
        try {
            const result = fn();
            if (result instanceof Promise) {
                result.catch((err) => this.reportContainedFault(source, err));
            }
        } catch (err) {
            this.reportContainedFault(source, err);
        }
    }

    // setInterval whose callback can never crash the process. A throw here is a bug
    // in our own code, so it goes to the loud fault channel.
    safeInterval(
        source: string,
        ms: number,
        fn: () => void | Promise<void>
    ): NodeJS.Timeout {
        return setInterval(() => this.runContained(source, fn), ms);
    }

    // Wrap a sync event listener so a throw in its body cannot escape emit(). A
    // throw in our listener body is our bug, so it is a fault.
    guardListener<A extends unknown[]>(
        source: string,
        fn: (...args: A) => void
    ): (...args: A) => void {
        return (...args: A) => {
            try {
                fn(...args);
            } catch (err) {
                this.reportContainedFault(source, err);
            }
        };
    }

    // Attach a persistent 'error' listener so an async stream error (e.g. ENOSPC) is
    // captured, not thrown. A disk/IO error is a real infrastructure fault, so it is
    // loud. Returns a probe that rethrows it at the next await so the owning
    // operation fails through its own try/catch and cleans up.
    captureStreamError(stream: EventEmitter, source: string): () => void {
        let captured: Error | null = null;
        stream.on('error', (err: unknown) => {
            if (captured) return;
            captured = err instanceof Error ? err : new Error(String(err));
            this.reportContainedFault(source, captured);
        });
        return () => {
            if (captured) throw captured;
        };
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
export function reportContainedFault(source: string, err: unknown): void {
    readyFaultGuard().reportContainedFault(source, err);
}

export function reportHandledPeerError(source: string, err: unknown): void {
    readyFaultGuard().reportHandledPeerError(source, err);
}

export function runContained(
    source: string,
    fn: () => void | Promise<void>
): void {
    readyFaultGuard().runContained(source, fn);
}

export function safeInterval(
    source: string,
    ms: number,
    fn: () => void | Promise<void>
): NodeJS.Timeout {
    return readyFaultGuard().safeInterval(source, ms, fn);
}

export function guardListener<A extends unknown[]>(
    source: string,
    fn: (...args: A) => void
): (...args: A) => void {
    return readyFaultGuard().guardListener(source, fn);
}

export function captureStreamError(
    stream: EventEmitter,
    source: string
): () => void {
    return readyFaultGuard().captureStreamError(stream, source);
}
