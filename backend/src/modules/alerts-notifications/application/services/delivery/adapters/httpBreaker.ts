// Per-(host, org) circuit breaker for outbound webhooks. Scoped by org so
// one tenant's broken endpoint can't gate every other tenant pointing
// at the same host (api.telegram.org, slack hooks, etc.). Open = fail
// fast so a flapping upstream cannot drain the delivery worker.
import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../../platform/config/envReader';

type State = 'closed' | 'open' | 'half-open';

interface HostState {
    state: State;
    failureTimes: number[]; // ms timestamps within the window
    openedAt?: number;
    halfOpenInFlight: boolean;
}

interface BreakerConfig {
    threshold: number;
    windowMs: number;
    cooldownMs: number;
    maxHosts: number;
}

export interface BreakerScope {
    host: string;
    organizationId: string;
}

function readConfig(): BreakerConfig {
    return {
        threshold: envInt('FM_HTTP_BREAKER_THRESHOLD', 5),
        windowMs: envInt('FM_HTTP_BREAKER_WINDOW_MS', 30_000),
        cooldownMs: envInt('FM_HTTP_BREAKER_COOLDOWN_MS', 60_000),
        maxHosts: envInt('FM_HTTP_BREAKER_MAX_HOSTS', 1024)
    };
}

function keyFor(scope: BreakerScope): string {
    return `${scope.organizationId}|${scope.host}`;
}

export interface BreakerDecision {
    allow: boolean;
    reason?: string;
}

/** What HttpBreaker offers its takers. */
export interface HttpBreakerContract
    extends Pick<
        HttpBreaker,
        | 'beforeRequest'
        | 'onSuccess'
        | 'onFailure'
        | 'resetForTests'
        | 'getStateForTests'
    > {}

@Injectable()
export class HttpBreaker implements HttpBreakerContract {
    // Map iteration order is insertion order — used as a cheap LRU.
    private readonly states = new Map<string, HostState>();

    private evictIfOverCap(maxHosts: number): void {
        while (this.states.size > maxHosts) {
            const oldest = this.states.keys().next().value;
            if (oldest === undefined) break;
            this.states.delete(oldest);
        }
    }

    private touchLru(key: string, state: HostState): void {
        this.states.delete(key);
        this.states.set(key, state);
    }

    private getOrInit(key: string): HostState {
        let s = this.states.get(key);
        if (!s) {
            s = {
                state: 'closed',
                failureTimes: [],
                halfOpenInFlight: false
            };
            this.states.set(key, s);
        } else {
            this.touchLru(key, s);
        }
        return s;
    }

    beforeRequest(scope: BreakerScope): BreakerDecision {
        const cfg = readConfig();
        const key = keyFor(scope);
        const s = this.getOrInit(key);
        this.evictIfOverCap(cfg.maxHosts);
        const now = Date.now();

        if (s.state === 'open') {
            if (
                s.openedAt !== undefined &&
                now - s.openedAt >= cfg.cooldownMs
            ) {
                s.state = 'half-open';
                s.halfOpenInFlight = false;
            } else {
                return {allow: false, reason: `CircuitOpen: ${scope.host}`};
            }
        }

        if (s.state === 'half-open') {
            if (s.halfOpenInFlight) {
                return {allow: false, reason: `CircuitOpen: ${scope.host}`};
            }
            s.halfOpenInFlight = true;
        }
        return {allow: true};
    }

    onSuccess(scope: BreakerScope): void {
        const s = this.states.get(keyFor(scope));
        if (!s) return;
        if (s.state === 'half-open') {
            s.state = 'closed';
        }
        s.failureTimes = [];
        s.openedAt = undefined;
        s.halfOpenInFlight = false;
    }

    onFailure(scope: BreakerScope): void {
        const cfg = readConfig();
        const s = this.getOrInit(keyFor(scope));
        const now = Date.now();
        s.halfOpenInFlight = false;

        if (s.state === 'half-open') {
            s.state = 'open';
            s.openedAt = now;
            return;
        }

        s.failureTimes = s.failureTimes.filter((t) => now - t < cfg.windowMs);
        s.failureTimes.push(now);
        if (s.failureTimes.length >= cfg.threshold) {
            s.state = 'open';
            s.openedAt = now;
        }
    }

    resetForTests(): void {
        this.states.clear();
    }

    getStateForTests(scope: BreakerScope): State | undefined {
        return this.states.get(keyFor(scope))?.state;
    }
}
