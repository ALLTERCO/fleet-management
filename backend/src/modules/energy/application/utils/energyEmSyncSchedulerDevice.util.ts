import {
    BRAKE_CALM_FRACTION,
    BRAKE_CUT_INTERVAL_S,
    backoffDelayS
} from './energyEmSyncScheduler.util';

import type {
    EmSyncChannelOutcome,
    EmSyncLane,
    EmSyncSlotLimit
} from '../types/energyEmSyncScheduler.types';
import type {EmSyncArming} from '../types/energyEmSyncSchedulerDevice.types';

/** Next eligibility from the finished pass; the fresh seq keeps rotation starvation-free */
export function armEmSync(input: {
    outcome: EmSyncChannelOutcome;
    prevLane: EmSyncLane;
    prevFailures: number;
    nowS: number;
    jitterS: number;
    gentleS: number;
    failBaseS: number;
    failMaxS: number;
}): EmSyncArming {
    if (input.outcome === 'advanced') {
        // Still draining history: continue inside the catch-up reserve so live work is not crowded
        return {lane: 'catchup', nextEligibleTs: input.nowS, failures: 0};
    }
    if (input.outcome === 'deferred') {
        // Still behind, no error: queue again at once, keeping the existing failure count
        return {
            lane: 'catchup',
            nextEligibleTs: input.nowS,
            failures: input.prevFailures
        };
    }
    if (input.outcome === 'failed') {
        // Stay in the lane already charged, so a broken device cannot escape its reserve
        return {
            lane: input.prevLane,
            failures: input.prevFailures + 1,
            nextEligibleTs:
                input.nowS +
                backoffDelayS({
                    failures: input.prevFailures,
                    baseS: input.failBaseS,
                    maxS: input.failMaxS
                }) +
                input.jitterS
        };
    }
    // 'at_edge' and 'no_data': the device has nothing further to give right now.
    return {
        lane: 'live',
        nextEligibleTs: input.nowS + input.gentleS + input.jitterS,
        failures: 0
    };
}

/** AIMD on sync slots: p95 over target or waiting pool halves (min floor); under 80% adds 1 */
export function nextSlotLimit(input: {
    slots: EmSyncSlotLimit;
    min: number;
    max: number;
    activePasses: number;
    slotsFullHeld: number;
    poolWaiting: boolean;
    // Pages or writes wait for pull admission: more slots only queue there.
    admissionWaiting: boolean;
    p95: ReadonlyArray<{ms: number | undefined; targetMs: number}>;
    nowS: number;
}): EmSyncSlotLimit {
    const {slots} = input;
    const hot =
        input.poolWaiting ||
        input.p95.some((s) => s.ms !== undefined && s.ms > s.targetMs);
    if (hot) {
        const held = input.poolWaiting ? 'pool_waiting' : 'latency_high';
        if (input.nowS - slots.cutAtS < BRAKE_CUT_INTERVAL_S) {
            return {...slots, held};
        }
        return {
            limit: Math.max(
                input.min,
                Math.floor(Math.min(slots.limit, input.activePasses) / 2)
            ),
            cutAtS: input.nowS,
            held
        };
    }
    // Growth needs proof the writes are fast: a p95 with too few writes holds.
    if (input.p95.some((s) => s.ms === undefined)) {
        return {...slots, held: 'latency_unknown'};
    }
    const calm = input.p95.every(
        (s) => s.ms !== undefined && s.ms < s.targetMs * BRAKE_CALM_FRACTION
    );
    if (!calm) return {...slots, held: 'latency_high'};
    if (input.slotsFullHeld === 0) return {...slots, held: 'no_demand'};
    if (input.admissionWaiting) return {...slots, held: 'admission_waiting'};
    const limit = Math.min(input.max, slots.limit + 1);
    return limit > slots.limit
        ? {limit, cutAtS: slots.cutAtS}
        : {limit, cutAtS: slots.cutAtS, held: 'at_max'};
}

// Devices per lane; `floor` catch-up devices pass every brake, filling the reserve first
export function laneTakes(
    input: {
        live: number;
        catchup: number;
        slots: number;
        liveSlots: number;
        hardSlots: number;
        reserved: number;
        reserveFree: number;
        active: number;
        room: number;
        stop: boolean;
        paused: boolean;
    },
    floor: number
): {owed: number; liveTake: number; catchupTake: number} {
    const braked = input.paused
        ? 0
        : Math.min(
              input.catchup,
              Math.max(0, input.reserved - input.active),
              input.room
          );
    const owed = Math.max(Math.min(floor, input.reserveFree), braked);
    // Live's own share stays open while floor passes run past the limit.
    const liveTake = Math.min(
        input.live,
        Math.max(0, input.slots - owed, input.liveSlots),
        input.hardSlots
    );
    const brakedTake = input.stop
        ? 0
        : Math.min(
              input.catchup,
              Math.max(0, input.slots - liveTake),
              input.room
          );
    const floorTake = Math.min(floor, Math.max(0, input.hardSlots - liveTake));
    return {owed, liveTake, catchupTake: Math.max(floorTake, brakedTake)};
}
