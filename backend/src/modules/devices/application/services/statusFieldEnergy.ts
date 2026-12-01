// Energy meter status fields that device.status does not store, read from device_em instead.

import {queryRows} from '../../../../platform/database/PostgresProvider';
import {notDeletedSql} from '../utils/device/notDeletedSql';
import {statusFieldQuery} from '../utils/shelly.dataTypes';
import {classify, counterFields} from './ports/statusFieldClassifier.slot';

export type StatusFieldEnergy =
    | {channel: number; tag: string; phase: string; counter?: undefined}
    | {channel: number; counter: 'act_wh' | 'act_ret_wh'};

/** Where device_em keeps an energy meter status field, if it keeps it. */
export function energyOfStatusField(
    field: string
): StatusFieldEnergy | undefined {
    if (statusFieldQuery(field) !== 'energy.query') return undefined;
    const dot = field.indexOf('.');
    const componentKey = field.slice(0, dot);
    const fieldName = field.slice(dot + 1);
    const [type, index] = componentKey.split(':');
    const channel = Number(index);
    const counter = counterFields(type);
    if (counter) {
        // A counter keeps its cumulative meaning, so it reads the meter counter, not per-bucket energy.
        if (fieldName === counter.act) return {channel, counter: 'act_wh'};
        if (fieldName === counter.ret) return {channel, counter: 'act_ret_wh'};
        return undefined;
    }
    // shortcut: em total_* fields have no stored tag and read empty; map them if a binding needs one.
    const classified = classify({componentKey, fieldName});
    return classified
        ? {channel, tag: classified.tag, phase: classified.phase}
        : undefined;
}

interface StatusFieldRange {
    internalIds: number[];
    fromDate: Date;
    toDate: Date;
}

// Params $1 devices, $2 organization (NULL for a cross-organization actor), $3 from, $4 to, $5 channel, $6 tag, $7 phase.
function rangeParams(
    organizationId: string | null,
    range: StatusFieldRange,
    energy: StatusFieldEnergy
): unknown[] {
    const base = [
        range.internalIds,
        organizationId,
        range.fromDate.toISOString(),
        range.toDate.toISOString(),
        energy.channel
    ];
    return energy.counter === undefined
        ? [...base, energy.tag, energy.phase]
        : base;
}

// One field's values in the range: the meter counter per 15-minute step, or the raw readings.
function samplesSql(energy: StatusFieldEnergy): string {
    if (energy.counter !== undefined) {
        return `SELECT c.bucket AS ts, c.device, c.${energy.counter} AS val
                  FROM device_em.em_counter_reading c
                  JOIN device.list dl ON dl.id = c.device
                 WHERE c.device = ANY($1::int[])
                   AND ($2::text IS NULL OR dl.organization_id = $2::text)
                   AND ${notDeletedSql('dl')}
                   AND c.bucket >= $3::timestamptz
                   AND c.bucket <= $4::timestamptz
                   AND c.channel = $5::smallint
                   AND c.${energy.counter} IS NOT NULL`;
    }
    return `SELECT r.ts, r.device, r.val
              FROM device_em.fn_stats_readings(
                       $1::int[], $3::timestamptz, $4::timestamptz,
                       ARRAY[$6::varchar(30)], FALSE) r
              JOIN device.list dl ON dl.id = r.device
             WHERE ($2::text IS NULL OR dl.organization_id = $2::text)
               AND ${notDeletedSql('dl')}
               AND r.ts >= $3::timestamptz
               AND r.ts <= $4::timestamptz
               AND r.channel IS NOT DISTINCT FROM $5::smallint
               AND r.phase IS NOT DISTINCT FROM $7::varchar(1)`;
}

/** Value changes of an energy field, in the device.fn_status_timeline row shape. */
export function readStatusFieldEnergyTimeline(
    organizationId: string | null,
    range: StatusFieldRange,
    energy: StatusFieldEnergy
) {
    return queryRows<{
        ts: Date;
        value: number | null;
        prev_value: number | null;
    }>(
        `WITH samples AS (${samplesSql(energy)}),
        ordered AS (
            SELECT ts, device, val,
                   LAG(val) OVER (PARTITION BY device ORDER BY ts) AS prev
              FROM samples
        )
        SELECT ts, val AS value, prev AS prev_value
          FROM ordered
         WHERE prev IS DISTINCT FROM val
         ORDER BY device, ts`,
        rangeParams(organizationId, range, energy)
    );
}

/** Hourly avg/min/max of an energy field, in the device.fn_status_chart row shape. */
export function readStatusFieldEnergyChart(
    organizationId: string | null,
    range: StatusFieldRange,
    energy: StatusFieldEnergy
) {
    type ChartRow = {
        bucket: Date;
        device_id: number;
        avg_val: number | null;
        min_val: number | null;
        max_val: number | null;
    };
    const params = rangeParams(organizationId, range, energy);
    if (energy.counter !== undefined) {
        return queryRows<ChartRow>(
            `WITH samples AS (${samplesSql(energy)})
            SELECT time_bucket(INTERVAL '1 hour', ts) AS bucket,
                   device AS device_id,
                   AVG(val) AS avg_val, MIN(val) AS min_val, MAX(val) AS max_val
              FROM samples
             GROUP BY 1, 2
             ORDER BY 1`,
            params
        );
    }
    // An hour bucket reads the 15-minute rollup, open blocks included.
    return queryRows<ChartRow>(
        `SELECT time_bucket(INTERVAL '1 hour', e.bucket) AS bucket,
                e.device AS device_id,
                SUM(e.sum_val) / NULLIF(SUM(e.sample_count), 0) AS avg_val,
                MIN(e.min_val) AS min_val,
                MAX(e.max_val) AS max_val
           FROM device_em.fn_energy_15min_rows(
                    $1::int[], time_bucket(INTERVAL '15 min', $3::timestamptz),
                    $4::timestamptz, ARRAY[$6::varchar(30)]) e
           JOIN device.list dl ON dl.id = e.device
          WHERE ($2::text IS NULL OR dl.organization_id = $2::text)
            AND ${notDeletedSql('dl')}
            AND e.channel IS NOT DISTINCT FROM $5::smallint
            AND e.phase IS NOT DISTINCT FROM $7::varchar(1)
          GROUP BY 1, 2
          ORDER BY 1`,
        params
    );
}
