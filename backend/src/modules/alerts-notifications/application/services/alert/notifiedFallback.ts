// When a rule last notified about one particular alert, keyed by the alert's
// identity rather than by the row that happened to carry it.
//
// The row is not the identity. With dedupeWindowSec at 0 — the default — a
// resolve-then-refire inserts a fresh row every time, so an instance-keyed
// memory (and last_notified_at, which lives on the row) both reset on every
// flap. Cooldown then never applied and a flapping sensor paged on every
// flap. Keying on rule + fingerprint survives the new row, which is what
// "wait between notifications" has to mean.
//
// The DB stays authoritative for a row that lives on: last_notified_at commits
// with the alert and its delivery, and this memory takes the larger time.
import {Injectable} from '@nestjs/common';

import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';

// Safety bound, not an operator tunable. TTL outlasts the longest cooldown.
const MAX_ENTRIES = 50_000;
const TTL_MS = 24 * 60 * 60 * 1000;

export interface AlertIdentity {
    ruleId: number;
    fingerprint: string;
}

function keyOf(identity: AlertIdentity): string {
    return `${identity.ruleId}:${identity.fingerprint}`;
}

/** What the notified fallback offers its takers: record and read the last notification time of an alert identity. */
export interface NotifiedFallbackContract {
    recordNotifiedFallback(identity: AlertIdentity): void;
    getNotifiedFallbackMs(identity: AlertIdentity): number | undefined;
}

/** A bounded map of the last notification time per alert identity (rule + fingerprint). */
@Injectable()
export class NotifiedFallback implements NotifiedFallbackContract {
    private readonly fallback = new BoundedMap<string, number>({
        maxSize: MAX_ENTRIES,
        ttlMs: TTL_MS
    });

    public recordNotifiedFallback(identity: AlertIdentity): void {
        this.fallback.set(keyOf(identity), Date.now());
    }

    public getNotifiedFallbackMs(identity: AlertIdentity): number | undefined {
        return this.fallback.get(keyOf(identity));
    }

    /** Test seam — the map outlives a single test file otherwise. */
    public resetNotifiedFallbackForTests(): void {
        this.fallback.clear();
    }
}
