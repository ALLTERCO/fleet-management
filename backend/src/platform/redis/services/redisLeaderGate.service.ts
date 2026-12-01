// Named-lease helper so multiple subsystems can share the same primitive.
// Workers register a lease at start, sample isLeader(name) at tick-time.

import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';
import {leadership} from './redisServices.service';

import type {LeadershipPort} from '../ports';

/** What LeaderGate offers its takers. */
export interface LeaderGateContract
    extends Pick<
        LeaderGate,
        | 'startLeaderGate'
        | 'isLeader'
        | 'setIsLeaderOverrideForTests'
        | 'stopLeaderGate'
        | 'stopLeaderGates'
    > {}

@Injectable()
export class LeaderGate implements LeaderGateContract {
    private readonly logger = getLogger('leader-gate');

    private readonly gates = new Map<string, LeadershipPort>();

    private testOverride: ((name: string) => boolean) | null = null;

    async startLeaderGate(name: string): Promise<void> {
        if (this.gates.has(name)) return;
        const lease = leadership.create({name});
        this.gates.set(name, lease);
        try {
            await lease.start();
        } catch (err) {
            this.logger.warn('leader gate %s start failed', name, {err});
        }
    }

    isLeader(name: string): boolean {
        if (this.testOverride) return this.testOverride(name);
        return this.gates.get(name)?.isLeader() ?? false;
    }

    // Test seam: force isLeader() to return a deterministic value so
    // the worker tick path is exercisable without a real Redis lease.
    setIsLeaderOverrideForTests(fn: ((name: string) => boolean) | null): void {
        this.testOverride = fn;
    }

    /** Stops one named lease; the others keep running. */
    async stopLeaderGate(name: string): Promise<void> {
        const lease = this.gates.get(name);
        this.gates.delete(name);
        await lease?.stop();
    }

    async stopLeaderGates(): Promise<void> {
        const stops: Promise<void>[] = [];
        for (const [, lease] of this.gates) stops.push(lease.stop());
        this.gates.clear();
        await Promise.allSettled(stops);
    }
}
