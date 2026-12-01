// One meter record to raw rows, so pulled and pushed minutes store identically

import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../../types/energyMetrics.types';
import {
    derivedRecordRows,
    isStorableEmValue,
    pushEmRecordRow,
    recordEnergySources
} from '../../utils/energyEmRecordRows.util';

import type {
    EmDataBlock,
    MeasurementField
} from '../../types/energyEmRecordRows.types';
import type {
    EmRecordRow,
    EmRecordStatsRows,
    IndexedField,
    RecordEnergySource
} from '../../types/energyEmRecordRowsDevice.types';

export class EmSyncPeriodError extends Error {
    readonly code = 'EM_SYNC_PERIOD_INVALID';

    constructor() {
        super('EM_SYNC_PERIOD_INVALID');
        this.name = 'EmSyncPeriodError';
    }
}

export function parseEmSyncPeriod(value: unknown): number {
    if (typeof value !== 'number' && typeof value !== 'string') {
        throw new EmSyncPeriodError();
    }
    const period = Number(value);
    if (!Number.isInteger(period) || period <= 0 || period > 2_147_483_647) {
        throw new EmSyncPeriodError();
    }
    return period;
}

/** What EmRecordRows offers its takers. */
interface EmRecordRowsContract
    extends Pick<EmRecordRows, 'buildEmStatsBatch'> {}

@Injectable()
export class EmRecordRows implements EmRecordRowsContract {
    private readonly logger = getLogger('message-parser');

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private reportOutOfRange(input: {
        device: number;
        channel: number;
        ts: number;
        field: string;
        value: unknown;
    }): void {
        if (!Number.isFinite(input.value)) return;
        this.observabilityRecorder.incrementCounter(
            METRIC.emSyncValuesOutOfRange
        );
        this.logger.warn(
            'em-sync value out of range device=%d channel=%d ts=%d field=%s',
            input.device,
            input.channel,
            input.ts,
            input.field
        );
    }

    // Rows of one device record: each mapped key, then the values derived from its energies.
    private recordRows(input: {
        record: number[];
        ts: number;
        period: number;
        fields: readonly IndexedField[];
        energySources: readonly RecordEnergySource[];
        device: number;
        channel: number;
    }): EmRecordRow[] {
        const out: EmRecordRow[] = [];
        for (const {idx, ref, phase} of input.fields) {
            const val = input.record[idx];
            if (!isStorableEmValue(val)) {
                this.reportOutOfRange({...input, field: ref, value: val});
                continue;
            }
            out.push({
                tag: ref,
                phase,
                ts: input.ts,
                val,
                period: input.period
            });
        }
        for (const source of input.energySources) {
            out.push(...derivedRecordRows({...input, source}));
        }
        return out;
    }

    // Drops values PostgreSQL cannot store and defaults a missing phase to 'z'
    buildEmStatsBatch(input: {
        fields: MeasurementField[];
        payload: {
            keys: string[];
            data: EmDataBlock[];
        };
        device: number;
        channel: number;
    }): EmRecordStatsRows {
        const fields = input.fields
            .map((v) => ({...v, idx: input.payload.keys.indexOf(v.name)}))
            .filter((v) => v.idx > -1);
        const energySources = recordEnergySources(fields);
        const rows: EmRecordStatsRows = {
            p_device: [],
            p_tag: [],
            p_domain: [],
            p_phase: [],
            p_channel: [],
            p_ts: [],
            p_val: [],
            p_period: [],
            p_source: 'em_sync' // the 1-minute meter record — billing-grade
        };
        for (const {values, ts, period: reportedPeriod} of input.payload.data) {
            const period = parseEmSyncPeriod(reportedPeriod);
            // Record j covers [ts + j*period, ts + (j+1)*period); one block ts would collapse them
            for (let j = 0; j < values.length; j++) {
                for (const row of this.recordRows({
                    record: values[j],
                    ts: ts + j * period,
                    period,
                    fields,
                    energySources,
                    device: input.device,
                    channel: input.channel
                })) {
                    pushEmRecordRow(rows, {
                        ...row,
                        device: input.device,
                        channel: input.channel
                    });
                }
            }
        }
        return rows;
    }
}
