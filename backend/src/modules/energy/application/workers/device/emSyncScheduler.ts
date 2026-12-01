import {
    byDeletion,
    byWait,
    leadingUrgent,
    noHeldDevices,
    reservedNow,
    takeHead,
    tenantCapFirst
} from '../../utils/energyEmSyncScheduler.util';
import {laneTakes} from '../../utils/energyEmSyncSchedulerDevice.util';

import type {
    EmSyncCandidate,
    EmSyncHoldReason,
    EmSyncLane
} from '../../types/energyEmSyncScheduler.types';
import type {EmSyncPlan} from '../../types/energyEmSyncSchedulerDevice.types';

/** Order by (nextEligibleTs, seq) live, deletion time in catch-up, not map order */
export function pickDueEmSyncDevices(input: {
    candidates: ReadonlyArray<EmSyncCandidate>;
    nowS: number;
    availableSlots: number;
    /** Free slots under the hard maximum; only floor passes use those past availableSlots. */
    hardSlots?: number;
    /** Free slots of live's share: the slot limit minus the reserve minus running live syncs. */
    liveSlots?: number;
    availableChannels: number;
    activeCatchupSlots: number;
    reservedCatchupSlots: number;
    poolWaiting: boolean;
    poolHot: boolean;
    /** Downstream buffer is at its catch-up high-water mark. */
    catchupPaused?: boolean;
    /** Running catch-up passes per tenant. */
    activeCatchupByTenant?: ReadonlyMap<string, number>;
    /** Most catch-up passes the latency brake allows, running ones included. */
    catchupLimit?: number;
    /** Catch-up devices whose meter deletes before this are urgent. */
    floorBeforeS?: number;
    /** Keep-pace passes for every urgent meter, running ones included. */
    floorPasses?: number;
}): EmSyncPlan {
    const live: EmSyncCandidate[] = [];
    const due: EmSyncCandidate[] = [];
    for (const c of input.candidates) {
        if (c.nextEligibleTs > input.nowS) continue;
        (c.lane === 'catchup' ? due : live).push(c);
    }
    live.sort(byWait);
    // Half the reserve per tenant, so two backlogged tenants share it.
    const capped = tenantCapFirst(
        due.sort(byDeletion),
        input.activeCatchupByTenant ?? new Map(),
        Math.max(1, Math.floor(input.reservedCatchupSlots / 2))
    );
    const catchup = capped.queue;

    const slots = Math.max(0, input.availableSlots);
    const hardSlots = Math.max(0, input.hardSlots ?? slots);
    const lanes = {
        live: live.length,
        catchup: catchup.length,
        slots,
        liveSlots: Math.max(0, input.liveSlots ?? 0),
        hardSlots,
        reserved: reservedNow(input),
        reserveFree: Math.max(
            0,
            input.reservedCatchupSlots - input.activeCatchupSlots
        ),
        active: input.activeCatchupSlots,
        room: Math.max(
            0,
            (input.catchupLimit ?? Number.POSITIVE_INFINITY) -
                input.activeCatchupSlots
        ),
        stop: input.poolWaiting || input.catchupPaused === true,
        paused: input.catchupPaused === true
    };
    // Running catch-up counts toward the floor: under a brake the others stop after a page.
    const floor = Math.min(
        hardSlots,
        leadingUrgent(catchup, input.floorBeforeS),
        Math.max(0, (input.floorPasses ?? 0) - input.activeCatchupSlots)
    );
    const {owed, liveTake, catchupTake} = laneTakes(lanes, floor);
    const floorOverrides = catchupTake - laneTakes(lanes, 0).catchupTake;

    let channelBudget = Math.max(0, input.availableChannels);
    let blocked = false;
    const dispatch: {id: string; lane: EmSyncLane}[] = [];

    const push = (taken: EmSyncCandidate[]) => {
        for (const c of taken) dispatch.push({id: c.id, lane: c.lane});
    };

    // Fill the reserve first so earlier-arriving live traffic cannot consume it
    const owedFill = takeHead({
        queue: catchup,
        offset: 0,
        limit: Math.min(owed, catchupTake),
        channelBudget
    });
    push(owedFill.taken);
    channelBudget -= owedFill.channelsUsed;
    blocked ||= owedFill.blocked;

    const liveFill = takeHead({
        queue: live,
        offset: 0,
        limit: liveTake,
        channelBudget
    });
    push(liveFill.taken);
    channelBudget -= liveFill.channelsUsed;
    blocked ||= liveFill.blocked;

    const restFill = takeHead({
        queue: catchup,
        offset: owedFill.taken.length,
        limit: catchupTake - owedFill.taken.length,
        channelBudget
    });
    push(restFill.taken);
    blocked ||= restFill.blocked;

    // Each lane dispatches a head of its queue, so everything after it is held.
    const liveHoldReason = (i: number): EmSyncHoldReason => {
        if (i < liveTake) return 'channels_full';
        return i < slots ? 'reserved_for_catchup' : 'slots_full';
    };
    const caughtUp = owedFill.taken.length + restFill.taken.length;
    const catchupHoldReason = (j: number): EmSyncHoldReason => {
        // A later device took the slot only because its tenant was under the cap.
        if (
            j >= capped.within &&
            caughtUp > 0 &&
            byDeletion(catchup[j], catchup[caughtUp - 1]) < 0
        ) {
            return 'tenant_cap';
        }
        if (j < catchupTake) return 'channels_full';
        if (lanes.paused) return 'buffer_paused';
        if (input.poolWaiting) return 'pool_waiting';
        if (j >= lanes.room) return 'brake_limit';
        if (j >= slots) return 'slots_full';
        // Live took the slot: the reserve was used up, or halved by a hot pool.
        return input.poolHot &&
            j < input.reservedCatchupSlots - input.activeCatchupSlots
            ? 'pool_hot'
            : 'catchup_reserve_full';
    };
    const held = noHeldDevices();
    let oldestUnpickedWaitS = 0;
    for (let i = liveFill.taken.length; i < live.length; i++) {
        held.live[liveHoldReason(i)]++;
        const waited = input.nowS - live[i].nextEligibleTs;
        if (waited > oldestUnpickedWaitS) oldestUnpickedWaitS = waited;
    }
    for (let j = caughtUp; j < catchup.length; j++) {
        held.catchup[catchupHoldReason(j)]++;
        const waited = input.nowS - catchup[j].nextEligibleTs;
        if (waited > oldestUnpickedWaitS) oldestUnpickedWaitS = waited;
    }

    return {
        dispatch,
        dueLive: live.length,
        dueCatchup: catchup.length,
        oldestUnpickedWaitS,
        channelBlocked: blocked,
        floorOverrides,
        brake:
            floorOverrides === 0
                ? null
                : input.catchupPaused
                  ? 'buffer'
                  : input.poolWaiting || input.poolHot
                    ? 'pool'
                    : lanes.room < catchupTake
                      ? 'latency'
                      : 'slots',
        held
    };
}
