// A gather on a dead socket still resolves, so every run has an owner that can abandon it

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/services/counters';
import {BoundedMap} from '@platform/shared/services/boundedMap';
import {SingleFlight} from '@platform/shared/services/singleFlight';

import {HELD_TTL_MS} from '../../utils/deviceConnectionGatheredDeviceData.util';

import type {DeviceDataBundle} from '@modules/devices/public/types/devices.ingress.types';
import type {GatherAbandonReason} from '../../types/deviceIngress/deviceConnectionGatheredDeviceData.types';

export class GatherAbandonedError extends Error {
    constructor(
        readonly reason: GatherAbandonReason,
        // Set on 'deadline' only, so the operator log names the limit that hit.
        readonly deadlineMs?: number
    ) {
        super(`device gather abandoned: ${reason}`);
        this.name = 'GatherAbandonedError';
    }
}

interface GatherOnceOptions {
    /** Hard deadline for the run. Defaults to tuning.waitingRoom.gatherMaxMs. */
    maxMs?: number;
}

interface TakeGatheredOptions {
    /** Aborts the wait when the caller's init slot is reclaimed. */
    signal?: AbortSignal;
    /** How long to wait on an in-flight run. Defaults to tuning.waitingRoom.gatherTakeMs. */
    timeoutMs?: number;
}

interface GatherRun {
    readonly controller: AbortController;
    /** The deadline this run was started with, reported when it hits. */
    readonly maxMs: number;
    /** An accept already owns this run's result, so the run must not store it. */
    taken: boolean;
}

interface TakeOutcome {
    bundle?: DeviceDataBundle;
    abandon?: GatherAbandonReason;
}
// Bounded + TTL so a gather never consumed (device vanished before accept) isn't pinned
const HELD_MAX = 10_000;

function raceTake(
    inflight: Promise<DeviceDataBundle>,
    opts: TakeGatheredOptions
): Promise<TakeOutcome> {
    const timeoutMs = opts.timeoutMs ?? tuning.waitingRoom.gatherTakeMs;
    const signal = opts.signal;
    return new Promise<TakeOutcome>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        function settle(outcome: TakeOutcome): void {
            if (timer) clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(outcome);
        }
        function onAbort(): void {
            settle({abandon: 'reclaimed'});
        }
        timer = setTimeout(() => settle({abandon: 'take_timeout'}), timeoutMs);
        timer.unref?.();
        // A failed gather is not reusable — accept falls back to a fresh probe.
        inflight.then(
            (bundle) => settle({bundle}),
            () => settle({})
        );
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, {once: true});
    });
}

/** What GatheredDeviceData offers its takers. */
interface GatheredDeviceDataContract
    extends Pick<
        GatheredDeviceData,
        | 'gatherDeviceDataOnce'
        | 'takeGatheredData'
        | 'dropGatheredData'
        | 'hasGatheredData'
        | 'clearGatheredDataForTests'
    > {}

@Injectable()
export class GatheredDeviceData implements GatheredDeviceDataContract {
    private readonly flight = new SingleFlight<string, DeviceDataBundle>(
        'device-gather'
    );

    private readonly held = new BoundedMap<string, DeviceDataBundle>({
        maxSize: HELD_MAX,
        ttlMs: HELD_TTL_MS
    });

    // The live run per device, so whoever owns the device's fate can abandon it.
    private readonly runs = new Map<string, GatherRun>();

    // Reuse a saved or in-flight gather; a rejection is not kept so the next call retries
    gatherDeviceDataOnce(
        shellyID: string,
        gather: (signal: AbortSignal) => Promise<DeviceDataBundle>,
        opts: GatherOnceOptions = {}
    ): Promise<DeviceDataBundle> {
        const saved = this.held.get(shellyID);
        if (saved) return Promise.resolve(saved);
        const maxMs = opts.maxMs ?? tuning.waitingRoom.gatherMaxMs;
        return this.flight.run(shellyID, () =>
            this.runGather(shellyID, gather, maxMs)
        );
    }

    private async runGather(
        shellyID: string,
        gather: (signal: AbortSignal) => Promise<DeviceDataBundle>,
        maxMs: number
    ): Promise<DeviceDataBundle> {
        const run: GatherRun = {
            controller: new AbortController(),
            maxMs,
            taken: false
        };
        this.runs.set(shellyID, run);
        const timer = setTimeout(
            () => this.abandonRun(shellyID, run, 'deadline'),
            maxMs
        );
        timer.unref?.();
        try {
            return await this.settleGather(shellyID, run, gather);
        } finally {
            clearTimeout(timer);
            // Compare-and-delete: an abandoned run must not evict its replacement.
            if (this.runs.get(shellyID) === run) this.runs.delete(shellyID);
        }
    }

    // An abandoned run reports why it was abandoned and its bundle is dropped, not stored
    private async settleGather(
        shellyID: string,
        run: GatherRun,
        gather: (signal: AbortSignal) => Promise<DeviceDataBundle>
    ): Promise<DeviceDataBundle> {
        try {
            const bundle = await gather(run.controller.signal);
            run.controller.signal.throwIfAborted();
            if (!run.taken) this.held.set(shellyID, bundle);
            return bundle;
        } catch (error) {
            run.controller.signal.throwIfAborted();
            throw error;
        }
    }

    private abandonRun(
        shellyID: string,
        run: GatherRun,
        reason: GatherAbandonReason
    ): void {
        if (run.controller.signal.aborted) return;
        if (this.runs.get(shellyID) === run) {
            this.flight.forget(shellyID);
            this.runs.delete(shellyID);
        }
        const deadlineMs = reason === 'deadline' ? run.maxMs : undefined;
        run.controller.abort(new GatherAbandonedError(reason, deadlineMs));
        incrementLabeledCounter('device_gather_abandoned_total', {reason});
    }

    // If accept lands mid-gather, wait on it instead of re-probing, until deadline or signal
    async takeGatheredData(
        shellyID: string,
        opts: TakeGatheredOptions = {}
    ): Promise<DeviceDataBundle | undefined> {
        const saved = this.held.get(shellyID);
        if (saved) {
            this.held.delete(shellyID);
            return saved;
        }
        const inflight = this.flight.peek(shellyID);
        const run = this.runs.get(shellyID);
        if (!inflight || !run) return undefined;
        run.taken = true;
        const outcome = await raceTake(inflight, opts);
        if (outcome.abandon) this.abandonRun(shellyID, run, outcome.abandon);
        return outcome.bundle;
    }

    dropGatheredData(shellyID: string): void {
        this.held.delete(shellyID);
        const run = this.runs.get(shellyID);
        if (run) this.abandonRun(shellyID, run, 'socket_closed');
    }

    hasGatheredData(shellyID: string): boolean {
        return this.held.has(shellyID);
    }

    clearGatheredDataForTests(): void {
        for (const [shellyID, run] of this.runs) {
            this.abandonRun(shellyID, run, 'socket_closed');
        }
        this.runs.clear();
        this.held.clear();
    }
}
