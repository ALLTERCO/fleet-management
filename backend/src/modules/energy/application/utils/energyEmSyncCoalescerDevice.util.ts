import {concatColumn} from './energyEmSyncCoalescer.util';

import type {
    EmSyncBlock,
    EmSyncCursor,
    EmSyncRows
} from '../types/energyEmSyncCoalescer.types';

// First page's lease is kept so a batch partly read by a closed connection is fenced whole
export function joinEmSyncPages(pages: readonly EmSyncBlock[]): EmSyncBlock {
    if (pages.length === 1) return pages[0];
    const rows = concatRows(
        pages.map((page) => page.rows),
        pages[0].rows.p_period !== undefined
    );
    const last = pages[pages.length - 1].cursor;
    const cursor: EmSyncCursor = {
        device: last.device,
        ...(last.organizationId ? {organizationId: last.organizationId} : {}),
        channel: last.channel,
        created: last.created
    };
    const fence = pages[0].cursor.fence;
    if (fence) cursor.fence = fence;
    const gaps = pages.flatMap((page) => page.cursor.gaps ?? []);
    if (gaps.length > 0) cursor.gaps = gaps;
    return {rows, cursor};
}

// Pages of several channels as one write: rows in page order, every cursor.
export function joinEmSyncBlocks(blocks: readonly EmSyncBlock[]): {
    rows: EmSyncRows;
    cursors: EmSyncCursor[];
} {
    const cursors = blocks.map((block) => block.cursor);
    if (blocks.length === 1) return {rows: blocks[0].rows, cursors};
    const rows = concatRows(
        blocks.map((block) => block.rows),
        false
    );
    return {rows, cursors};
}

// One native concat per column; key order matches the clone so stringified bytes match
function concatRows(
    list: readonly EmSyncRows[],
    periodBeforeSource: boolean
): EmSyncRows {
    const periods = list.some((rows) => rows.p_period)
        ? concatColumn(
              list.map(
                  (rows) =>
                      rows.p_period ??
                      Array<number | null>(rows.p_ts.length).fill(null)
              )
          )
        : undefined;
    const rows: EmSyncRows = {
        p_device: concatColumn(list.map((r) => r.p_device)),
        p_tag: concatColumn(list.map((r) => r.p_tag)),
        p_domain: concatColumn(list.map((r) => r.p_domain)),
        p_phase: concatColumn(list.map((r) => r.p_phase)),
        p_channel: concatColumn(list.map((r) => r.p_channel)),
        p_ts: concatColumn(list.map((r) => r.p_ts)),
        p_val: concatColumn(list.map((r) => r.p_val)),
        ...(periods && periodBeforeSource ? {p_period: periods} : {}),
        p_source: list[0].p_source
    };
    if (periods && !periodBeforeSource) rows.p_period = periods;
    return rows;
}
