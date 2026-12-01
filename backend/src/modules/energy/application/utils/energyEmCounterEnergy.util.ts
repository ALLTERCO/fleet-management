import type {
    EmCounterEnergy,
    EmCounterStatus,
    EmCounterSummary
} from '../types/energyEmCounterEnergy.types';
import type {
    CounterSummaryRow,
    DbCaller,
    EmCounterSpan,
    EmSpanEnergy
} from '../types/energyEmCounterEnergyServices.types';

/** Spans the counter needs, in order: start edge, end edge, then each break. */
export function counterSpans(
    summary: EmCounterSummary,
    period: EmCounterSpan
): EmCounterSpan[] {
    return [
        {from: period.from, to: summary.first.ts},
        {from: summary.last.ts, to: period.to},
        ...summary.breaks.map((b) => ({from: b.from, to: b.to}))
    ];
}

// A span that is not known makes the total unknown: the counter is never guessed.
export function counterEnergyBetween(
    summary: EmCounterSummary,
    spans: ReadonlyArray<EmSpanEnergy | null>
): EmCounterEnergy {
    const [start = null, end = null, ...bridges] = spans;
    const status = statusOf(start, end, bridges);
    const known = [start, end, ...bridges].filter(
        (span): span is EmSpanEnergy => span !== null
    );
    return {
        device: summary.device,
        channel: summary.channel,
        tag: summary.tag,
        status,
        counterWh:
            status === 'known'
                ? summary.riseWh + known.reduce((sum, s) => sum + s.wh, 0)
                : null,
        edgeUncertaintyWh:
            status === 'known'
                ? known.reduce((sum, s) => sum + s.uncertaintyWh, 0)
                : 0,
        breaks: summary.breaks.length,
        gapS: summary.gapS,
        peakBlockWh: summary.peakBlockWh
    };
}

function statusOf(
    start: EmSpanEnergy | null,
    end: EmSpanEnergy | null,
    bridges: ReadonlyArray<EmSpanEnergy | null>
): EmCounterStatus {
    if (start === null && end === null) return 'edges_unknown';
    if (start === null) return 'start_unknown';
    if (end === null) return 'end_unknown';
    if (bridges.some((b) => b === null)) return 'break_unbridged';
    return 'known';
}

// Two database calls whatever the channel count.
export async function readEmCounterEnergy(
    callDb: DbCaller,
    query: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
    }
): Promise<EmCounterEnergy[]> {
    if (query.internalIds.length === 0 || query.tags.length === 0) return [];
    const summaryResult = await callDb('device_em.fn_em_counter_summary', {
        p_devices: [...query.internalIds],
        p_from: query.from,
        p_to: query.to
    });
    const summaries = ((summaryResult?.rows ?? []) as CounterSummaryRow[])
        .filter((row) => query.tags.includes(row.tag))
        .map(toSummary)
        .filter((summary): summary is EmCounterSummary => summary !== null);
    const period = {from: query.from, to: query.to};
    const spansPer = summaries.map((summary) => counterSpans(summary, period));
    const energies = await readSpanEnergies(callDb, summaries, spansPer);
    let offset = 0;
    return summaries.map((summary, i) => {
        const count = spansPer[i].length;
        const result = counterEnergyBetween(
            summary,
            energies.slice(offset, offset + count)
        );
        offset += count;
        return result;
    });
}

async function readSpanEnergies(
    callDb: DbCaller,
    summaries: readonly EmCounterSummary[],
    spansPer: readonly EmCounterSpan[][]
): Promise<Array<EmSpanEnergy | null>> {
    const owners = spansPer.flatMap((spans, i) =>
        spans.map((span) => ({summary: summaries[i], span}))
    );
    if (owners.length === 0) return [];
    const result = await callDb('device_em.fn_em_span_energies', {
        p_device: owners.map((o) => o.summary.device),
        p_channel: owners.map((o) => o.summary.channel),
        p_tag: owners.map((o) => o.summary.tag),
        p_from: owners.map((o) => o.span.from),
        p_to: owners.map((o) => o.span.to)
    });
    const bySpan = new Map<number, EmSpanEnergy>();
    for (const row of (result?.rows ?? []) as Array<{
        span: number;
        wh: number | null;
        uncertainty_wh: number | null;
    }>) {
        if (row.wh === null) continue;
        bySpan.set(Number(row.span), {
            wh: Number(row.wh),
            uncertaintyWh: Number(row.uncertainty_wh ?? 0)
        });
    }
    // A span the database did not answer is not known.
    return owners.map((_, i) => bySpan.get(i + 1) ?? null);
}

function toSummary(row: CounterSummaryRow): EmCounterSummary | null {
    if (
        row.first_ts === null ||
        row.first_wh === null ||
        row.last_ts === null ||
        row.last_wh === null
    ) {
        return null;
    }
    return {
        device: row.device,
        channel: row.channel,
        tag: row.tag,
        first: {ts: new Date(row.first_ts), wh: Number(row.first_wh)},
        last: {ts: new Date(row.last_ts), wh: Number(row.last_wh)},
        riseWh: Number(row.rise_wh ?? 0),
        breaks: row.break_from.map((from, i) => ({
            from: new Date(from),
            to: new Date(row.break_to[i])
        })),
        gapS: Number(row.gap_s ?? 0),
        peakBlockWh: Number(row.peak_block_wh ?? 0)
    };
}
