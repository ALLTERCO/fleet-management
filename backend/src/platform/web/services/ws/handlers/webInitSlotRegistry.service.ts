import {Injectable} from '@nestjs/common';
// Lifecycle-tracked device-init slots. A slot is an object (owner, age,
// stage), not a bare counter, so a hung init that never releases is reclaimed
// by the watchdog instead of jamming the fleet silently.

// The init's current phase, so a reclaim names where it died: 'build' = the
// device probe/build, 'post-register' = the after-commit tasks, 'abandoned' =
// the reclaim never unwound and the slot was freed without it.
import type {
    CounterName,
    GaugeName,
    LabeledCounterName
} from '../../../../observability/services/counters';

export type InitStage = 'build' | 'post-register' | 'reclaimed' | 'abandoned';

// A wait on a dependency with no timeout can hold a reclaimed slot forever.
const ABANDON_GRACE_HOLD_MULTIPLE = 1;

export const INIT_QUEUE_STALE_REASON = 'init_queue_stale';
export const INIT_SLOT_RECLAIMED_REASON = 'init_slot_reclaimed';

export interface SlotHandle {
    readonly shellyID: string;
    // Aborted when the watchdog reclaims this slot, so the init it guards
    // unwinds (RPCs/awaits that honor the signal stop) instead of hanging.
    readonly signal: AbortSignal;
    // Records where the init currently is, so a reclaim names the slow step.
    setStage(stage: InitStage): void;
}

export interface MetricsSink {
    incrementCounter(name: CounterName, delta?: number): void;
    incrementLabeledCounter(
        name: LabeledCounterName,
        labels: Record<string, string>
    ): void;
    setGauge(name: GaugeName, value: number): void;
}

export interface RegistryConfig {
    maxConcurrent: number;
    queueMax: number;
    queueHighWaterPct: number;
    queueMaxWaitMs: number;
    // A slot held longer than this is treated as stuck and reclaimed.
    maxHoldMs: number;
}

export interface RegistryDeps {
    now: () => number;
    metrics: MetricsSink;
    log: (message: string) => void;
}

interface ActiveSlot {
    shellyID: string;
    activatedAtMs: number;
    // When the abort was raised, so the grace window is measured from the
    // reclaim and a late first sweep still gives the work time to unwind.
    reclaimedAtMs?: number;
    stage: InitStage;
    abort: AbortController;
}

interface QueuedInit {
    shellyID: string;
    queuedAtMs: number;
    resolve: (handle: SlotHandle) => void;
    reject: (err: Error) => void;
}

/** What InitSlotRegistry offers its takers. */
export interface InitSlotRegistryContract
    extends Pick<InitSlotRegistry, 'acquire' | 'release' | 'sweep' | 'stats'> {}

@Injectable()
export class InitSlotRegistry implements InitSlotRegistryContract {
    // Keyed by the handle so release/reclaim are O(1), not a scan.
    private readonly active = new Map<SlotHandle, ActiveSlot>();
    private queue: QueuedInit[] = [];
    // Cumulative stuck-slot reclaims since boot, surfaced in stats() so the
    // in-app monitor shows the self-heal count (Grafana gets it per-stage).
    private reclaimedTotal = 0;
    private readonly cfg: RegistryConfig;
    private readonly deps: RegistryDeps;

    constructor(cfg: RegistryConfig, deps: RegistryDeps) {
        this.cfg = cfg;
        this.deps = deps;
    }

    // Resolves to a handle once a slot is active. Null = queue over high-water,
    // so the caller refuses the device.
    acquire(shellyID: string): Promise<SlotHandle> | null {
        if (this.active.size < this.cfg.maxConcurrent) {
            return Promise.resolve(this.activate(shellyID));
        }
        if (this.queue.length >= this.highWater()) {
            this.deps.metrics.incrementCounter('device_inits_queue_dropped');
            return null;
        }
        return new Promise<SlotHandle>((resolve, reject) => {
            this.queue.push({
                shellyID,
                queuedAtMs: this.deps.now(),
                resolve,
                reject
            });
        });
    }

    release(handle: SlotHandle): void {
        if (!this.active.has(handle)) return;
        this.deps.metrics.incrementCounter('device_inits_completed');
        this.removeAndPromote(handle);
    }

    // Watchdog tick. Call on a timer. Reads top-down: drain give-ups, reclaim
    // the stuck, free the ones that never unwound, publish the snapshot.
    sweep(): void {
        this.pruneStaleQueue();
        this.reclaimStuckSlots();
        this.abandonExpiredSlots();
        this.publishGauges();
    }

    private reclaimStuckSlots(): void {
        const now = this.deps.now();
        for (const [handle, slot] of [...this.active]) {
            if (now - slot.activatedAtMs >= this.cfg.maxHoldMs) {
                this.reclaimSlot(handle, slot);
            }
        }
    }

    // Abort a stuck init but retain its slot until the guarded continuation
    // actually unwinds and calls release(). Promoting immediately would make
    // the registry report maxConcurrent while the orphaned JS work kept
    // running, violating the real concurrency cap.
    private reclaimSlot(_handle: SlotHandle, slot: ActiveSlot): void {
        if (slot.stage === 'reclaimed') return;
        const now = this.deps.now();
        const heldMs = now - slot.activatedAtMs;
        this.deps.log(
            `init-slot STUCK shellyID=${slot.shellyID} heldMs=${heldMs} stage=${slot.stage} — reclaiming`
        );
        this.deps.metrics.incrementLabeledCounter(
            'device_init_slot_reclaimed_total',
            {stage: slot.stage}
        );
        this.reclaimedTotal++;
        slot.stage = 'reclaimed';
        slot.reclaimedAtMs = now;
        slot.abort.abort(new Error(INIT_SLOT_RECLAIMED_REASON));
    }

    // The abort was ignored: the guarded work never called release(). Hold the
    // slot no longer, or one uncancellable wait caps the fleet for good.
    private abandonExpiredSlots(): void {
        const now = this.deps.now();
        const graceMs = this.cfg.maxHoldMs * ABANDON_GRACE_HOLD_MULTIPLE;
        for (const [handle, slot] of [...this.active]) {
            if (slot.stage !== 'reclaimed') continue;
            const reclaimedAtMs = slot.reclaimedAtMs ?? slot.activatedAtMs;
            if (now - reclaimedAtMs < graceMs) continue;
            this.abandonSlot(handle, slot, now - slot.activatedAtMs);
        }
    }

    private abandonSlot(
        handle: SlotHandle,
        slot: ActiveSlot,
        heldMs: number
    ): void {
        this.deps.log(
            `init-slot ABANDONED shellyID=${slot.shellyID} heldMs=${heldMs} — freeing the slot, the work never unwound`
        );
        this.deps.metrics.incrementLabeledCounter(
            'device_init_slot_reclaimed_total',
            {stage: 'abandoned'}
        );
        slot.stage = 'abandoned';
        this.removeAndPromote(handle);
    }

    stats(): {
        active: number;
        queued: number;
        oldestHeldMs: number;
        oldestQueuedMs: number;
        reclaimedTotal: number;
    } {
        return {
            active: this.active.size,
            queued: this.queue.length,
            oldestHeldMs: this.oldestHeldMs(),
            oldestQueuedMs: this.oldestQueuedMs(),
            reclaimedTotal: this.reclaimedTotal
        };
    }

    // --- internals ----------------------------------------------------

    private activate(shellyID: string): SlotHandle {
        const slot: ActiveSlot = {
            shellyID,
            activatedAtMs: this.deps.now(),
            stage: 'build',
            abort: new AbortController()
        };
        const handle: SlotHandle = {
            shellyID,
            signal: slot.abort.signal,
            setStage: (stage: InitStage) => {
                if (slot.stage === 'reclaimed') return;
                if (slot.stage === 'abandoned') return;
                slot.stage = stage;
            }
        };
        this.active.set(handle, slot);
        this.deps.metrics.incrementCounter('device_inits_started');
        return handle;
    }

    private removeAndPromote(handle: SlotHandle): void {
        this.active.delete(handle);
        this.pruneStaleQueue();
        const next = this.queue.shift();
        if (!next) return;
        next.resolve(this.activate(next.shellyID));
    }

    private pruneStaleQueue(): void {
        const cutoff = this.deps.now() - this.cfg.queueMaxWaitMs;
        while (this.queue.length > 0 && this.queue[0].queuedAtMs < cutoff) {
            const stale = this.queue.shift();
            if (!stale) break;
            this.deps.metrics.incrementCounter(
                'device_inits_queue_stale_dropped'
            );
            stale.reject(new Error(INIT_QUEUE_STALE_REASON));
        }
    }

    private highWater(): number {
        return Math.floor(
            (this.cfg.queueMax * this.cfg.queueHighWaterPct) / 100
        );
    }

    private oldestHeldMs(): number {
        const now = this.deps.now();
        let oldest = 0;
        for (const slot of this.active.values()) {
            const held = now - slot.activatedAtMs;
            if (held > oldest) oldest = held;
        }
        return oldest;
    }

    // The queue is FIFO, so the front entry has waited the longest. This is the
    // signal that a storm (e.g. 2k accepts) is backed up behind the slot cap.
    private oldestQueuedMs(): number {
        if (this.queue.length === 0) return 0;
        return this.deps.now() - this.queue[0].queuedAtMs;
    }

    private publishGauges(): void {
        this.deps.metrics.setGauge(
            'device_init_slots_active',
            this.active.size
        );
        this.deps.metrics.setGauge(
            'device_init_slots_queued',
            this.queue.length
        );
        this.deps.metrics.setGauge(
            'device_init_slot_oldest_held_ms',
            this.oldestHeldMs()
        );
        this.deps.metrics.setGauge(
            'device_init_slot_oldest_queued_ms',
            this.oldestQueuedMs()
        );
    }
}
