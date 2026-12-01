// Live /shelly sockets by credential proof; an unproven one only takes an id after the incumbent fails a ping.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {fitCloseReason} from '../../utils/deviceConnectionSessionProof.util';

import type WebSocket from 'ws';
import type {TakeoverVerdict} from '../../types/deviceIngress/deviceConnectionSessionProof.types';

interface SessionEntry {
    ws: WebSocket;
    proven: boolean;
}

/** What SessionProof offers its takers. */
interface SessionProofContract
    extends Pick<
        SessionProof,
        | 'noteSession'
        | 'isProvenSession'
        | 'hasLiveSession'
        | 'closeDeviceSession'
        | 'decideTakeover'
        | 'mayCommit'
        | 'clearSessionProofForTests'
    > {}

@Injectable()
export class SessionProof implements SessionProofContract {
    private readonly sessions = new Map<string, SessionEntry>();

    // One ping in flight per device id; later callers share its answer.
    private readonly challenges = new Map<string, Promise<boolean>>();

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    noteSession(shellyID: string, ws: WebSocket, proven: boolean): void {
        this.sessions.set(shellyID, {ws, proven});
        // A later socket may already own the id; only the owner clears it.
        ws.once('close', () => {
            if (this.sessions.get(shellyID)?.ws === ws)
                this.sessions.delete(shellyID);
        });
    }

    private liveEntry(shellyID: string): SessionEntry | undefined {
        const entry = this.sessions.get(shellyID);
        return entry && entry.ws.readyState === entry.ws.OPEN
            ? entry
            : undefined;
    }

    /** True only for an open socket that connected with a credential. */
    isProvenSession(shellyID: string): boolean {
        return this.liveEntry(shellyID)?.proven === true;
    }

    hasLiveSession(shellyID: string): boolean {
        return this.liveEntry(shellyID) !== undefined;
    }

    /** Operator relief: closes the live socket that holds the id. */
    closeDeviceSession(shellyID: string, reason: string): boolean {
        const entry = this.liveEntry(shellyID);
        if (!entry) return false;
        entry.ws.close(1008, fitCloseReason(reason));
        return true;
    }

    private challenge(shellyID: string, entry: SessionEntry): Promise<boolean> {
        const running = this.challenges.get(shellyID);
        if (running) return running;
        const startedAt = performance.now();
        const asked = SessionProof.pingAnswered(
            entry.ws,
            tuning.deviceIngress.takeoverChallengeMs
        ).finally(() => {
            this.challenges.delete(shellyID);
            this.observabilityRecorder.setGauge(
                CONN_METRIC.deviceTakeoverChallengeMs,
                performance.now() - startedAt
            );
        });
        this.challenges.set(shellyID, asked);
        return asked;
    }

    /** Unproven newcomer: free id ok, refused by an incumbent answering a ping, else replaces */
    async decideTakeover(input: {
        shellyID: string;
        newcomer: WebSocket;
        proven: boolean;
    }): Promise<TakeoverVerdict> {
        const known = this.sessions.get(input.shellyID);
        const incumbent =
            known && known.ws !== input.newcomer ? known : undefined;
        if (!incumbent) return {action: 'register', incumbent: null};
        if (input.proven) return {action: 'replace', incumbent: incumbent.ws};
        const alive =
            incumbent.ws.readyState === incumbent.ws.OPEN &&
            (await this.challenge(input.shellyID, incumbent));
        if (alive) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceTakeoverRefusedTotal
            );
            return {action: 'refuse', incumbent: incumbent.ws};
        }
        return {action: 'replace', incumbent: incumbent.ws};
    }

    /** Closes the verdict-to-commit gap: an id taken meanwhile is not replaced by unproven */
    mayCommit(input: {
        shellyID: string;
        newcomer: WebSocket;
        proven: boolean;
        verdict?: TakeoverVerdict;
    }): boolean {
        if (input.proven) return true;
        const current = this.liveEntry(input.shellyID);
        if (!current || current.ws === input.newcomer) return true;
        const judged = input.verdict;
        return judged?.action === 'replace' && judged.incumbent === current.ws;
    }

    clearSessionProofForTests(): void {
        this.sessions.clear();
        this.challenges.clear();
    }

    private static pingAnswered(
        ws: WebSocket,
        timeoutMs: number
    ): Promise<boolean> {
        return new Promise((resolve) => {
            if (ws.readyState !== ws.OPEN) {
                resolve(false);
                return;
            }
            const finish = (alive: boolean): void => {
                clearTimeout(timer);
                ws.off('pong', onPong);
                ws.off('close', onClose);
                resolve(alive);
            };
            const onPong = (): void => finish(true);
            const onClose = (): void => finish(false);
            const timer = setTimeout(() => finish(false), timeoutMs);
            ws.on('pong', onPong);
            ws.once('close', onClose);
            try {
                ws.ping();
            } catch {
                finish(false);
            }
        });
    }
}
