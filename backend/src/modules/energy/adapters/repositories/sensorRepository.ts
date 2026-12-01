import {Injectable} from '@nestjs/common';

import type {
    SensorDbCaller,
    SensorEventsRow,
    SensorNumericRow
} from '../../application/types/energySensorRepository.types';

interface SensorSourceCatalogRow {
    source_type: 'numeric' | 'event';
    device_id: number;
    source: string;
    kind: string;
    channel: number;
}

export interface SensorRepositoryDeps {
    callDb: SensorDbCaller;
    /** FM_SENSOR_TOTALS_READ: on reads the same rows from the stored hour/day/month tables. */
    totalsRead?: 'off' | 'on';
}

@Injectable()
export class SensorRepository {
    readonly #deps: SensorRepositoryDeps;

    constructor(deps: SensorRepositoryDeps) {
        this.#deps = deps;
    }

    /** Wrap device_sensor.fn_events_query — newest-first, optional kind filter. */
    async queryEvents(opts: {
        organizationId: string | null;
        internalIds: readonly number[];
        kind: string | null;
        from: Date;
        to: Date;
        limit?: number;
        offset?: number;
    }): Promise<SensorEventsRow[]> {
        if (opts.internalIds.length === 0) {
            return [];
        }
        const res = await this.#deps.callDb(
            'device_sensor.fn_events_query_with_observation',
            {
                p_organization_id: opts.organizationId,
                p_device_ids: [...opts.internalIds],
                p_kind: opts.kind,
                p_from: opts.from.toISOString(),
                p_to: opts.to.toISOString(),
                p_limit: opts.limit ?? null,
                p_offset: opts.offset ?? 0
            }
        );
        return ((res?.rows as SensorEventsDbRow[]) ?? []).map((row) => ({
            ...row,
            ts: row.ts instanceof Date ? row.ts.toISOString() : row.ts
        }));
    }

    /** Wraps fn_numeric_history: one kind, re-bucketed to weighted avg and true min/max */
    async queryNumeric(opts: {
        organizationId: string | null;
        internalIds: readonly number[];
        kind: string;
        source: string | null;
        from: Date;
        to: Date;
        bucket: string;
        limit?: number;
        offset?: number;
    }): Promise<SensorNumericRow[]> {
        if (opts.internalIds.length === 0) {
            return [];
        }
        const stored = this.#deps.totalsRead === 'on';
        const paged = stored || opts.offset !== undefined;
        const res = await this.#deps.callDb(
            stored
                ? 'device_sensor.fn_numeric_totals_history'
                : paged
                  ? 'device_sensor.fn_numeric_history_paged'
                  : 'device_sensor.fn_numeric_history',
            {
                p_organization_id: opts.organizationId,
                p_device_ids: [...opts.internalIds],
                p_kind: opts.kind,
                p_source: opts.source,
                p_from: opts.from.toISOString(),
                p_to: opts.to.toISOString(),
                p_bucket: opts.bucket,
                p_limit: opts.limit ?? null,
                ...(paged ? {p_offset: opts.offset ?? 0} : {})
            }
        );
        return (res?.rows as SensorNumericRow[]) ?? [];
    }

    /** Persisted sensor identities suitable for Operations policy selection. */
    async listOperationSourceCatalog(opts: {
        organizationId: string;
        internalIds: readonly number[];
    }): Promise<SensorSourceCatalogRow[]> {
        if (opts.internalIds.length === 0) return [];
        const res = await this.#deps.callDb(
            'device_sensor.fn_operation_source_catalog',
            {
                p_organization_id: opts.organizationId,
                p_device_ids: [...opts.internalIds]
            }
        );
        return (res?.rows as SensorSourceCatalogRow[]) ?? [];
    }
}

interface SensorEventsDbRow extends Omit<SensorEventsRow, 'ts'> {
    ts: string | Date;
}
