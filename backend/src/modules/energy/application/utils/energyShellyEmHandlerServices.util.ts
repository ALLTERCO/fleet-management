import {DAY_MS} from '@platform/shared/utils/timeUnits';

import {
    EM_RECORD_TS_FLOOR_S,
    energyRecordSpans,
    freePage,
    isEmSyncCursorPlausible,
    METER_RECORDS_MAX_PAGES,
    recordBlockEnd
} from './energyShellyEmHandler.util';

import type {EmDataBlock} from '../types/energyEmRecordRows.types';
import type {
    EmSyncBlock,
    EmSyncGap
} from '../types/energyEmSyncCoalescer.types';
import type {EmSyncPage} from '../types/energyEmSyncPullAdmission.types';
import type {
    EmSyncChannelLag,
    EmSyncPassDeps
} from '../types/energyShellyEmHandler.types';
import type {
    EmMeterHeldSpans,
    EmMeterRecordList,
    EmSyncPassDecision,
    EmSyncPassState,
    PulledPage
} from '../types/energyShellyEmHandlerServices.types';

export const day0 = (before = 90) => {
    const d = new Date(Date.now() - before * DAY_MS);
    return (
        new Date(
            Date.UTC(
                d.getUTCFullYear(),
                d.getUTCMonth(),
                d.getUTCDate(),
                0,
                0,
                0
            )
        ).getTime() / 1000
    );
};

// Held intervals of one GetRecords answer, oldest first; null if any block unplaceable
export function meterHeldSpans(answer: unknown): EmMeterHeldSpans | null {
    if (!answer || typeof answer !== 'object') return null;
    const blocks = (answer as {data_blocks?: unknown}).data_blocks;
    if (!Array.isArray(blocks)) return null;
    const spans: Array<{from: number; to: number}> = [];
    for (const block of blocks) {
        const {ts, period, records} = (block ?? {}) as Record<string, unknown>;
        if (
            !Number.isSafeInteger(ts) ||
            (ts as number) < EM_RECORD_TS_FLOOR_S ||
            !Number.isSafeInteger(period) ||
            (period as number) <= 0 ||
            !Number.isSafeInteger(records) ||
            (records as number) < 0
        ) {
            return null;
        }
        if ((records as number) === 0) continue;
        spans.push({
            from: ts as number,
            to: (ts as number) + (period as number) * (records as number)
        });
    }
    spans.sort((x, y) => x.from - y.from || x.to - y.to);
    return {from: spans.map((x) => x.from), to: spans.map((x) => x.to)};
}

// Pages GetRecords by ts, from the oldest interval, until a page brings no new block.
export async function readMeterRecordList(
    ask: (ts: number) => Promise<unknown>
): Promise<EmMeterRecordList | null> {
    const from: number[] = [];
    const to: number[] = [];
    let ts = 0;
    for (let page = 0; page < METER_RECORDS_MAX_PAGES; page++) {
        const spans = meterHeldSpans(await ask(ts));
        if (!spans) return null;
        let added = 0;
        spans.from.forEach((f, i) => {
            if (f < ts) return;
            from.push(f);
            to.push(spans.to[i]);
            added++;
        });
        if (added === 0) return {from, to, complete: true};
        ts = Math.max(...to);
    }
    return {from, to, complete: false};
}

// Blocks with an unset or future clock are not stored since their minutes cannot be placed
export function usableRecordBlocks(input: {
    data: EmDataBlock[];
    nowS: number;
}): {usable: EmDataBlock[]; rejected: number} {
    const usable = input.data.filter((block) => {
        const end = recordBlockEnd(block);
        return (
            end !== null &&
            block.ts >= EM_RECORD_TS_FLOOR_S &&
            isEmSyncCursorPlausible(end, input.nowS)
        );
    });
    return {usable, rejected: input.data.length - usable.length};
}

export function emSyncLagSnapshot(input: {
    entries: Iterable<EmSyncChannelLag>;
    caughtUpSlackSeconds: number;
}): {
    worst: EmSyncChannelLag;
    laggedChannels: number;
    channelsBeyondCaughtUpSlack: number;
} {
    let worst = {deviceId: '', channel: -1, lagSeconds: 0};
    let laggedChannels = 0;
    let channelsBeyondCaughtUpSlack = 0;
    for (const entry of input.entries) {
        if (entry.lagSeconds > 0) laggedChannels++;
        if (entry.lagSeconds > input.caughtUpSlackSeconds) {
            channelsBeyondCaughtUpSlack++;
        }
        if (entry.lagSeconds > worst.lagSeconds) worst = entry;
    }
    return {worst, laggedChannels, channelsBeyondCaughtUpSlack};
}

// A block that did not buffer stops the pass without advancing the bookmark, avoiding gaps
export function emSyncPassDecision(input: {
    buffered: boolean;
    nextDate: number;
    cursor: number;
    nextTs: number | undefined;
    nowS: number;
    caughtUpSlackS: number;
}): EmSyncPassDecision {
    if (!input.buffered) {
        return {stop: true, bufferedOk: false, nextCursor: input.cursor};
    }
    if (!input.nextTs || input.nextDate <= input.cursor) {
        return {stop: true, bufferedOk: true, nextCursor: input.cursor};
    }
    if (input.nextDate >= input.nowS - input.caughtUpSlackS) {
        return {stop: true, bufferedOk: true, nextCursor: input.nextDate};
    }
    return {stop: false, bufferedOk: true, nextCursor: input.nextDate};
}

// Unstored stretches inside a pull's claim are device gaps, recorded once, never re-pulled
export function deviceGapsInPull(input: {
    requestedTs: number;
    claimedUntil: number;
    rows: EmSyncBlock['rows'];
}): EmSyncGap[] {
    const gaps: EmSyncGap[] = [];
    let at = input.requestedTs;
    for (const span of energyRecordSpans(input.rows)) {
        if (span.from >= input.claimedUntil) break;
        if (span.from > at) gaps.push({from: at, to: span.from});
        at = Math.max(at, span.to);
    }
    if (at < input.claimedUntil) {
        gaps.push({from: at, to: input.claimedUntil});
    }
    return gaps;
}

// A pass holding pages never waits for room, so held pages cannot keep every pass waiting
export async function reservePlace(
    deps: EmSyncPassDeps,
    state: EmSyncPassState
): Promise<EmSyncPage | null> {
    const next = state.next;
    state.next = null;
    if (next) return next;
    if (!deps.reservePage) return freePage;
    if (!(await storeHeld(deps, state))) return null;
    state.passedOn = 0;
    return deps.reservePage(state.cursor);
}

// Holds the page for its batch; a full batch, by pages or rows, is stored.
export async function holdPage(
    deps: EmSyncPassDeps,
    state: EmSyncPassState,
    page: PulledPage
): Promise<boolean> {
    const rows = state.held.reduce((sum, p) => sum + p.rows, page.rows);
    if (
        state.held.length > 0 &&
        rows > (deps.batchMaxRows ?? Number.POSITIVE_INFINITY)
    ) {
        let stored = false;
        try {
            stored = await storeHeld(deps, state);
        } finally {
            // The page is not held yet, so no later write frees its place.
            if (!stored) page.place.release();
        }
        if (!stored) return false;
    }
    state.held.push(page);
    if (state.held.length < (deps.batchPages ?? 1)) return true;
    return storeHeld(deps, state);
}

// Stores the held pages in one write; on failure none of them is accepted.
export async function storeHeld(
    deps: EmSyncPassDeps,
    state: EmSyncPassState
): Promise<boolean> {
    const pages = state.held.splice(0);
    if (pages.length === 0) return !state.failed;
    const writeS = deps.pass?.seconds.write ?? 0;
    let stored = false;
    try {
        stored = await deps.storeBlocks(pages);
    } finally {
        for (const page of pages) page.place.release();
    }
    if (!stored) {
        state.failed = true;
        return false;
    }
    // Batch time to write admission is shared by its pages so slow DB does not raise demand
    const writtenS = (deps.pass?.seconds.write ?? 0) - writeS;
    const seconds =
        ((deps.now() - pages[0].startedAt) / 1000 - writtenS) / pages.length;
    for (const page of pages) {
        state.lastGood = page.nextDate;
        deps.onAcceptedCursor?.(page.nextDate);
        // An empty answer is the end of history, not a page cost.
        if (page.records > 0) deps.onPageMeasured?.(seconds, page.records);
    }
    return true;
}
