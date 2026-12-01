// Sessions whose socket closed but whose events are still being captured,
// keyed by owner + connectionId, each with a grace timer.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {getLogger} from '../../../shared/services/logging/logger';
import {KeyedSerialQueue} from './webKeyedSerialQueue.service';

import type {SessionCapture} from './webSessionCapture.service';

export interface SessionOwner {
    userId: string;
    organizationId: string | undefined;
}

export interface ResumePolicy {
    graceMs: number;
    maxGapEvents: number;
    probeMs: number;
}

export interface ParkedSession {
    owner: SessionOwner;
    capture: SessionCapture;
    /** Ends capture and deletes the stream; runs when grace expires. */
    discard: () => Promise<void>;
}

interface ParkedEntry extends ParkedSession {
    timer: NodeJS.Timeout;
}

export function sessionKey(owner: SessionOwner, connectionId: string): string {
    return `${owner.userId}:${connectionId}`;
}

export function sameOwner(left: SessionOwner, right: SessionOwner): boolean {
    return (
        left.userId === right.userId &&
        left.organizationId === right.organizationId
    );
}

/** What SessionResumeRegistry offers its takers. */
export interface SessionResumeRegistryContract
    extends Pick<
        SessionResumeRegistry,
        | 'resumePolicy'
        | 'parkSession'
        | 'findParkedSession'
        | 'unparkSession'
        | 'discardParkedForScope'
        | 'discardParkedForUser'
        | 'discardParkedSessions'
        | 'setResumePolicyForTests'
        | 'resetParkedSessionsForTests'
    > {}

@Injectable()
export class SessionResumeRegistry implements SessionResumeRegistryContract {
    private readonly logger = getLogger('session-resume');

    private readonly parked = new Map<string, ParkedEntry>();

    constructor(
        private readonly queue: KeyedSerialQueue,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private policyOverride: ResumePolicy | undefined;

    // Grace never outlives the stream TTL, and the gap never exceeds MAXLEN, so
    // Redis can't trim or expire a gap entry the resume still promises.
    resumePolicy(): ResumePolicy {
        if (this.policyOverride) return this.policyOverride;
        return {
            graceMs: Math.min(tuning.ws.resumeGraceMs, tuning.ws.streamTtlMs),
            maxGapEvents: Math.min(
                tuning.ws.resumeMaxEvents,
                tuning.ws.streamMaxlen
            ),
            probeMs: tuning.ws.resumeProbeMs
        };
    }

    parkSession(key: string, session: ParkedSession): void {
        // Under the session lock so a resume never races the stream delete.
        const timer = setTimeout(
            () =>
                this.queue
                    .runExclusive(key, () => this.expireParkedSession(key))
                    .catch((err) =>
                        this.logger.warn(
                            'parked session %s grace discard failed',
                            key,
                            {
                                err
                            }
                        )
                    ),
            this.resumePolicy().graceMs
        );
        timer.unref();
        this.parked.set(key, {...session, timer});
        this.observabilityRecorder.setGauge(
            'ws_resume_parked_sessions',
            this.parked.size
        );
    }

    findParkedSession(key: string): ParkedSession | undefined {
        return this.parked.get(key);
    }

    /** Stops the grace timer; the caller now owns the session. */
    unparkSession(key: string): void {
        const entry = this.parked.get(key);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.parked.delete(key);
        this.observabilityRecorder.setGauge(
            'ws_resume_parked_sessions',
            this.parked.size
        );
    }

    private async expireParkedSession(key: string): Promise<void> {
        const entry = this.parked.get(key);
        if (!entry) return;
        this.unparkSession(key);
        this.observabilityRecorder.incrementCounter('ws_resume_grace_expired');
        await entry.discard();
    }

    // A grant change ends the parked sessions it touches: their gap was routed
    // under the old grant, and a resume would replay it. The client resyncs.
    discardParkedForScope(organizationId: string): number {
        return this.discardParkedSessions(
            (owner) => owner.organizationId === organizationId
        );
    }

    discardParkedForUser(userId: string): number {
        return this.discardParkedSessions((owner) => owner.userId === userId);
    }

    discardParkedSessions(matches: (owner: SessionOwner) => boolean): number {
        let discarded = 0;
        for (const [key, entry] of this.parked) {
            if (!matches(entry.owner)) continue;
            discarded++;
            this.queue
                .runExclusive(key, async () => {
                    if (this.parked.get(key) !== entry) return;
                    this.unparkSession(key);
                    await entry.discard();
                })
                .catch((err) =>
                    this.logger.warn(
                        'parked session %s grant discard failed',
                        key,
                        {err}
                    )
                );
        }
        return discarded;
    }

    setResumePolicyForTests(policy: ResumePolicy | undefined): void {
        this.policyOverride = policy;
    }

    async resetParkedSessionsForTests(): Promise<void> {
        const keys = [...this.parked.keys()];
        for (const key of keys) await this.expireParkedSession(key);
    }
}
