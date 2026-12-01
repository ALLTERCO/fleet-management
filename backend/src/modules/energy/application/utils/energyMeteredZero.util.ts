import type {MeteredZeroRequest} from '../types/energyMeteredZero.types';
import type {Energy15minByChannelRow} from '../types/energyRepository.types';

// Instantaneous AC tags a powered meter publishes each cycle; tells 'consumed nothing' from 'silent'
const LIVENESS_TAGS = ['power', 'voltage'] as const;

// Any earlier bucket proves a counter reading existed before the period
const COUNTER_HISTORY_START = new Date(0);

/** An unchanged counter writes no bucket, so a live idle meter looks like a silent one */
export async function readMeteredZeroRows(
    input: MeteredZeroRequest
): Promise<Energy15minByChannelRow[]> {
    if (input.metric.commodity !== 'electricity') return [];
    if (input.internalIds.length === 0) return [];
    const liveness = await input.repo.queryOperationalMetric15minByChannel({
        internalIds: input.internalIds,
        from: input.from,
        to: input.to,
        tags: LIVENESS_TAGS,
        commodity: 'electricity'
    });
    const liveDevices = [...new Set(liveness.map((sample) => sample.device))];
    if (liveDevices.length === 0) return [];
    const metered = await input.repo.queryChannelEnergyTotals({
        internalIds: liveDevices,
        from: COUNTER_HISTORY_START,
        to: input.from,
        tags: [input.metric.consumptionTag]
    });
    const bucket = input.from.toISOString();
    const readings: Energy15minByChannelRow[] = [];
    for (const point of metered) {
        if (point.channel === null) continue;
        readings.push({
            bucket,
            device: point.device,
            channel: point.channel,
            tag: input.metric.consumptionTag,
            energy_wh: 0
        });
    }
    return readings;
}

/** Empty read is the only point a measured zero can be told from a silent meter */
export async function meteredRowsOrZero(
    measured: Energy15minByChannelRow[],
    readZeroRows: () => Promise<Energy15minByChannelRow[]>
): Promise<Energy15minByChannelRow[]> {
    if (measured.length > 0) return measured;
    return readZeroRows();
}
