// Wraps device_em.fn_data_quality — owns the I/O; helper owns the result shape.

import {Injectable} from '@nestjs/common';

import {GRANULARITY_MAP} from '../../../../../platform/config/energy';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';

import type {DataQualityResult} from '../../utils/report/dataQuality';

export interface DataQualityFetchInput {
    readonly deviceIds: readonly number[];
    readonly from: Date;
    readonly to: Date;
    readonly granularity: string;
}

interface Row {
    device: number;
    actual_buckets: number;
    expected: number;
    score: number | null;
}

function hasFetchInput({deviceIds, from, to}: DataQualityFetchInput): boolean {
    return deviceIds.length > 0 && to.getTime() > from.getTime();
}

function reshapeRows(rows: readonly Row[]): DataQualityResult {
    const perDevice = new Map<number, number>();
    let sum = 0;
    for (const r of rows) {
        const score = r.score ?? 0;
        perDevice.set(r.device, +score.toFixed(3));
        sum += score;
    }
    return {
        overall: +(sum / rows.length).toFixed(3),
        // Window-level (same for every device row); callers guarantee rows>0.
        expectedBucketsPerDevice: rows[0].expected,
        perDevice
    };
}

/** What the energy report summary calls to read per-device data quality. */
export interface DataQualityRepoContract {
    fetchDataQuality(input: DataQualityFetchInput): Promise<DataQualityResult>;
}

@Injectable()
export class DataQualityRepo implements DataQualityRepoContract {
    private readonly logger = getLogger('dataQualityRepo');

    private readonly EMPTY: DataQualityResult = {
        overall: 1,
        expectedBucketsPerDevice: 0,
        perDevice: new Map()
    };

    public async fetchDataQuality(
        input: DataQualityFetchInput
    ): Promise<DataQualityResult> {
        if (!hasFetchInput(input)) return this.EMPTY;
        const bucket = GRANULARITY_MAP[input.granularity];
        if (!bucket) return this.EMPTY;
        const rows = await this.fetchRowsBestEffort(input, bucket);
        return rows.length === 0 ? this.EMPTY : reshapeRows(rows);
    }

    // Reports must not fail because a coverage lookup did — DQ degrades to "100%".
    private async fetchRowsBestEffort(
        {deviceIds, from, to}: DataQualityFetchInput,
        bucket: string
    ): Promise<Row[]> {
        try {
            const res = await PostgresProvider.callMethod(
                'device_em.fn_data_quality',
                {
                    p_devices: [...deviceIds],
                    p_from: from,
                    p_to: to,
                    p_bucket: bucket
                }
            );
            return (res?.rows ?? []) as Row[];
        } catch (err) {
            this.logger.warn(
                'data-quality fetch failed; section degraded: %s',
                err instanceof Error ? err.message : String(err)
            );
            return [];
        }
    }
}
