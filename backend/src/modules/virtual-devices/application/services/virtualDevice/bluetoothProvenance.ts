import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as postgres from '../../../../../platform/database/PostgresProvider';
import {jsonbParam} from '../../../../../platform/database/utils/databasePostgresJsonb.util';
import * as Observability from '../../../../../platform/observability/Observability';
import {
    type BluetoothGatewayIdentity,
    BluetoothTelemetryRouter,
    type BluetoothTelemetryRouterDeps,
    type BluetoothTelemetryRoutingResult,
    telemetryTargetKey
} from './bluetoothTelemetryRouter';

import type {BluetoothTelemetryArbiterPort} from '../../../../../platform/redis/ports';
import type {
    StatusBatch,
    StatusSourceDevice
} from '../../../../devices/public/types/devices.batchCoalescer.types';

export interface BluetoothProvenanceDeps {
    queryRows<T = unknown>(
        sql: string,
        params?: readonly unknown[]
    ): Promise<Array<T>>;
    acceptTelemetrySources?: BluetoothTelemetryArbiterPort['acceptMany'];
    loadRoutes?: BluetoothTelemetryRouterDeps['loadRoutes'];
}

export interface BluetoothStatusBatchEntry {
    sourceDeviceListId: number;
    field: string;
    value: unknown;
    ts: string;
}

export interface BluetoothSourceTarget {
    sourceDeviceListId: number;
    componentKey: string;
}

interface BluetoothSourceSample extends BluetoothSourceTarget {
    ts: string;
    rssi: number | null;
    payload: Record<string, unknown>;
}

interface BluetoothRoutedSample extends BluetoothSourceSample {
    bluDeviceListId: number;
    bluetoothExternalId: string;
    organizationId: string;
    transportId: string;
    gatewayExternalId: string;
    primary: boolean;
    /** False for a copy another gateway delivered first: it only refreshes its transport. */
    accepted: boolean;
}

export interface BluetoothProvenanceContext {
    sourceDevices: readonly StatusSourceDevice[];
    legacySourceMetadata: boolean;
}

export interface BluetoothProvenanceResult {
    recorded: number;
    skipped: number;
    statusRows: BluetoothProjectedStatusRow[];
    organizationIds: string[];
}

export interface BluetoothProjectedStatusRow {
    organizationId: string;
    externalId: string;
    deviceListId: number;
    tsSeconds: number;
    field: string;
    fieldGroup: string;
    value: number;
    prevValue: number;
}

const defaultDeps: BluetoothProvenanceDeps = {
    queryRows: postgres.queryRows
};
const BLUETOOTH_STATUS_FIELD_GROUP = 'bluetooth';

interface LoadRoutedSamplesInput {
    samples: readonly BluetoothSourceSample[];
    context: BluetoothProvenanceContext;
    deps: BluetoothProvenanceDeps;
}

/** What BluetoothProvenance offers its takers. */
export interface BluetoothProvenanceContract
    extends Pick<BluetoothProvenance, 'recordBluetoothGatewayStatusBatch'> {}

@Injectable()
export class BluetoothProvenance implements BluetoothProvenanceContract {
    public constructor(private readonly router: BluetoothTelemetryRouter) {}

    public async recordBluetoothGatewayStatusBatch(
        entries: readonly BluetoothStatusBatchEntry[],
        input: {
            context?: BluetoothProvenanceContext;
            deps?: BluetoothProvenanceDeps;
        } = {}
    ): Promise<BluetoothProvenanceResult> {
        const deps = input.deps ?? defaultDeps;
        const samples = bluetoothSamplesFromBatch(entries);
        if (samples.length === 0) return emptyResult();
        const routed = await this.loadRoutedBluetoothSamples({
            samples,
            context: input.context ?? {
                sourceDevices: [],
                legacySourceMetadata: true
            },
            deps
        });
        const recorded =
            routed.length === 0
                ? 0
                : await insertBluetoothProvenanceRows({samples: routed, deps});
        return bluetoothProvenanceResult({
            sampleCount: samples.length,
            writable: routed.filter((sample) => sample.accepted),
            recorded
        });
    }

    private async loadRoutedBluetoothSamples(
        input: LoadRoutedSamplesInput
    ): Promise<BluetoothRoutedSample[]> {
        const sources = await completeGatewaySources(
            input.samples,
            input.context,
            input.deps
        );
        if (sources.length === 0) return [];
        const routerDeps: Partial<BluetoothTelemetryRouterDeps> = {};
        if (input.deps.loadRoutes)
            routerDeps.loadRoutes = input.deps.loadRoutes;
        if (input.deps.acceptTelemetrySources) {
            routerDeps.arbiter = {
                acceptMany: input.deps.acceptTelemetrySources
            };
        }
        const routing = await this.router.routeBluetoothTelemetry({
            sources,
            targets: input.samples,
            deps: routerDeps
        });
        return input.samples.flatMap((sample) => routedSample(sample, routing));
    }
}

function routedSample(
    sample: BluetoothSourceSample,
    routing: BluetoothTelemetryRoutingResult
): BluetoothRoutedSample[] {
    const key = telemetryTargetKey(sample);
    const accepted = routing.accepted.get(key);
    const routed = accepted ?? routing.suppressed.get(key);
    if (!routed) return [];
    return [
        {
            ...sample,
            bluDeviceListId: routed.route.deviceListId,
            bluetoothExternalId: routed.route.externalId,
            organizationId: routed.route.organizationId,
            transportId: routed.route.transportId,
            gatewayExternalId: routed.gatewayExternalId,
            primary: routed.route.primary,
            accepted: accepted !== undefined
        }
    ];
}

async function completeGatewaySources(
    samples: readonly BluetoothSourceSample[],
    context: BluetoothProvenanceContext,
    deps: BluetoothProvenanceDeps
): Promise<BluetoothGatewayIdentity[]> {
    const sources = new Map(
        context.sourceDevices.map((source) => [
            source.deviceListId,
            source satisfies BluetoothGatewayIdentity
        ])
    );
    if (!context.legacySourceMetadata) return [...sources.values()];
    const missingIds = [
        ...new Set(
            samples
                .map((sample) => sample.sourceDeviceListId)
                .filter((id) => !sources.has(id))
        )
    ];
    if (missingIds.length === 0) return [...sources.values()];
    Observability.incrementCounter('blu_telemetry_legacy_source_queries_total');
    const legacy = await loadLegacyGatewaySources(missingIds, deps);
    for (const source of legacy) sources.set(source.deviceListId, source);
    return [...sources.values()];
}

async function loadLegacyGatewaySources(
    deviceListIds: readonly number[],
    deps: BluetoothProvenanceDeps
): Promise<BluetoothGatewayIdentity[]> {
    const rows = await deps.queryRows<{
        id: number;
        external_id: string;
        organization_id: string;
    }>(
        `SELECT id, external_id, organization_id
           FROM device.list
          WHERE id = ANY($1::integer[])
            AND organization_id IS NOT NULL`,
        [deviceListIds]
    );
    return rows.map((row) => ({
        deviceListId: row.id,
        externalId: row.external_id,
        organizationId: row.organization_id
    }));
}

interface InsertProvenanceInput {
    samples: readonly BluetoothRoutedSample[];
    deps: BluetoothProvenanceDeps;
}

// shortcut: two batches of one device committing at the same moment can both
// write the change row; add a per-device advisory lock if that noise matters.
async function insertBluetoothProvenanceRows(
    input: InsertProvenanceInput
): Promise<number> {
    const rows = await input.deps.queryRows<{recorded: number | string}>(
        `WITH input_rows AS (
            SELECT
                (row->>'bluDeviceListId')::integer AS blu_device_list_id,
                row->>'componentKey' AS component_key,
                (row->>'transportId')::uuid AS transport_id,
                NULLIF(row->>'rssi', '')::integer AS rssi,
                (row->>'receivedAt')::timestamptz AS received_at,
                (row->>'accepted')::boolean AS accepted
              FROM jsonb_array_elements($1::jsonb) row
        ),
        -- One row per transport: UPDATE ... FROM with several matching rows
        -- applies an unpredictable one, so the newest sample is chosen here.
        -- Refused copies count: their gateway still hears the device.
        transport_seen AS (
            SELECT
                transport_id,
                MAX(received_at) AS received_at,
                (ARRAY_AGG(rssi ORDER BY received_at DESC)
                    FILTER (WHERE rssi IS NOT NULL))[1] AS rssi
              FROM input_rows
             WHERE transport_id IS NOT NULL
             GROUP BY transport_id
        ),
        updated_transport AS (
            UPDATE device.blu_transport bt
               SET last_seen_at = GREATEST(
                       COALESCE(bt.last_seen_at, seen.received_at),
                       seen.received_at
                   ),
                   last_rssi = CASE
                       WHEN bt.last_seen_at IS NULL
                         OR seen.received_at >= bt.last_seen_at
                       THEN COALESCE(seen.rssi, bt.last_rssi)
                       ELSE bt.last_rssi
                   END,
                   updated_at = NOW()
              FROM transport_seen seen
             WHERE bt.id = seen.transport_id
             RETURNING bt.id
        ),
        -- The newest accepted sample per device names the gateway that hears it now.
        newest_per_device AS (
            SELECT DISTINCT ON (blu_device_list_id)
                blu_device_list_id,
                component_key,
                transport_id,
                rssi,
                received_at
              FROM input_rows
             WHERE accepted
             ORDER BY blu_device_list_id, received_at DESC, component_key
        ),
        inserted AS (
            INSERT INTO device.blu_sample_provenance (
                blu_device_list_id,
                component_key,
                transport_id,
                rssi,
                received_at
            )
            SELECT
                c.blu_device_list_id,
                c.component_key,
                c.transport_id,
                c.rssi,
                c.received_at
              FROM newest_per_device c
              LEFT JOIN LATERAL (
                SELECT p.transport_id, p.received_at
                  FROM device.blu_sample_provenance p
                 WHERE p.blu_device_list_id = c.blu_device_list_id
                 ORDER BY p.received_at DESC, p.id DESC
                 LIMIT 1
              ) latest ON true
             -- A row on first hearing, then only when the gateway changes and
             -- the last row is older than the hold, so racing gateways cannot
             -- write a row per packet.
             WHERE latest.received_at IS NULL
                OR (latest.transport_id IS DISTINCT FROM c.transport_id
                    AND latest.received_at
                        < c.received_at - $2::bigint * INTERVAL '1 millisecond')
             -- ORDER matters, and not for the output. Every row inserted here
             -- takes a FOR KEY SHARE lock on its device.blu_device parent to
             -- satisfy the foreign key. Two status batches draining at once that
             -- carry the same two BLU devices in different orders each hold one
             -- lock and wait for the other: deadlock 40P01, observed as
             --   "while locking tuple (8,3) in relation blu_device".
             -- Sorting by the parent key makes every transaction take those locks
             -- in the same order, so one waits instead of both dying.
             ORDER BY c.blu_device_list_id
            ON CONFLICT DO NOTHING
            RETURNING 1
        )
        SELECT COUNT(*) AS recorded FROM inserted`,
        [
            jsonbParam(provenanceInputRows(input.samples)),
            tuning.virtualDevice.bluProvenanceGatewayHoldMs
        ]
    );
    return Number(rows[0]?.recorded ?? 0);
}

// Provenance answers "which gateway hears this device since when"; it is kept
// for a bounded window. Deletes walk the per-device time index in bounded batches.
export async function deleteExpiredBluetoothProvenance(
    input: {retentionDays: number; batchSize: number; maxBatches: number},
    deps: Pick<BluetoothProvenanceDeps, 'queryRows'> = defaultDeps
): Promise<number> {
    let deleted = 0;
    for (let batch = 0; batch < input.maxBatches; batch += 1) {
        const rows = await deps.queryRows<{deleted: number | string}>(
            `WITH expired AS (
                SELECT expired.id
                  FROM device.blu_device bd
                 CROSS JOIN LATERAL (
                    SELECT p.id
                      FROM device.blu_sample_provenance p
                     WHERE p.blu_device_list_id = bd.device_list_id
                       AND p.received_at < NOW() - make_interval(days => $1)
                     ORDER BY p.received_at
                     LIMIT $2
                 ) expired
                 LIMIT $2
            ),
            removed AS (
                DELETE FROM device.blu_sample_provenance p
                 USING expired
                 WHERE p.id = expired.id
                RETURNING 1
            )
            SELECT COUNT(*) AS deleted FROM removed`,
            [input.retentionDays, input.batchSize]
        );
        const count = Number(rows[0]?.deleted ?? 0);
        deleted += count;
        if (count < input.batchSize) break;
    }
    return deleted;
}

interface ProvenanceResultInput {
    sampleCount: number;
    writable: readonly BluetoothRoutedSample[];
    recorded: number;
}

function bluetoothProvenanceResult(
    input: ProvenanceResultInput
): BluetoothProvenanceResult {
    return {
        recorded: input.recorded,
        skipped: Math.max(0, input.sampleCount - input.writable.length),
        statusRows: projectedStatusRows(input.writable),
        organizationIds: [
            ...new Set(input.writable.map((sample) => sample.organizationId))
        ]
    };
}

export function bluetoothProjectedStatusBatch(
    rows: readonly BluetoothProjectedStatusRow[]
): StatusBatch | null {
    if (rows.length === 0) return null;
    return {
        p_ts: rows.map((row) => row.tsSeconds),
        p_id: rows.map((row) => row.deviceListId),
        p_field: rows.map((row) => row.field),
        p_field_group: rows.map((row) => row.fieldGroup),
        p_value: rows.map((row) => row.value),
        p_prev_value: rows.map((row) => row.prevValue)
    };
}

function emptyResult(): BluetoothProvenanceResult {
    return {recorded: 0, skipped: 0, statusRows: [], organizationIds: []};
}

function provenanceInputRows(
    writable: readonly BluetoothRoutedSample[]
): Array<Record<string, unknown>> {
    // Sorted by the parent key, matching the ORDER BY in the insert above. One
    // batch's samples arrive in whatever order the gateways reported them; two
    // batches meeting the same devices in opposite orders is what deadlocked on
    // the blu_device foreign key.
    return [...writable]
        .sort(
            (a, b) =>
                a.bluDeviceListId - b.bluDeviceListId ||
                a.componentKey.localeCompare(b.componentKey) ||
                a.ts.localeCompare(b.ts)
        )
        .map((row) => ({
            bluDeviceListId: row.bluDeviceListId,
            componentKey: row.componentKey,
            transportId: row.transportId,
            rssi: row.rssi,
            receivedAt: row.ts,
            accepted: row.accepted
        }));
}

function bluetoothSamplesFromBatch(
    entries: readonly BluetoothStatusBatchEntry[]
): BluetoothSourceSample[] {
    const samples = new Map<string, BluetoothSourceSample>();
    for (const entry of entries) {
        const split = splitStatusField(entry.field);
        if (!split || !isBluetoothSourceComponent(split.componentKey)) continue;
        const key = `${entry.sourceDeviceListId}\0${split.componentKey}\0${entry.ts}`;
        const sample =
            samples.get(key) ??
            ({
                sourceDeviceListId: entry.sourceDeviceListId,
                componentKey: split.componentKey,
                ts: entry.ts,
                rssi: null,
                payload: {}
            } satisfies BluetoothSourceSample);
        sample.payload[split.field] = entry.value;
        if (split.field === 'rssi' && typeof entry.value === 'number') {
            sample.rssi = Number.isFinite(entry.value) ? entry.value : null;
        }
        samples.set(key, sample);
    }
    return [...samples.values()];
}

function projectedStatusRows(
    writable: readonly BluetoothRoutedSample[]
): BluetoothProjectedStatusRow[] {
    return writable.flatMap(projectSampleStatusRows);
}

function projectSampleStatusRows(
    sample: BluetoothRoutedSample
): BluetoothProjectedStatusRow[] {
    const tsSeconds = epochSeconds(sample.ts);
    if (tsSeconds === null) return [];
    return Object.entries(sample.payload)
        .filter((entry): entry is [string, number] => finiteNumberEntry(entry))
        .map(([fieldName, value]) => ({
            deviceListId: sample.bluDeviceListId,
            organizationId: sample.organizationId,
            externalId: sample.bluetoothExternalId,
            tsSeconds,
            field: `${sample.componentKey}.${fieldName}`,
            fieldGroup: BLUETOOTH_STATUS_FIELD_GROUP,
            value,
            prevValue: value
        }));
}

function finiteNumberEntry(
    entry: [string, unknown]
): entry is [string, number] {
    return typeof entry[1] === 'number' && Number.isFinite(entry[1]);
}

function epochSeconds(value: string): number | null {
    const millis = Date.parse(value);
    if (!Number.isFinite(millis)) return null;
    // Keeps ms so projected status rows match the gateway row's ts.
    return millis / 1000;
}

function splitStatusField(
    field: string
): {componentKey: string; field: string} | null {
    const dot = field.lastIndexOf('.');
    if (dot <= 0 || dot === field.length - 1) return null;
    const componentKey = field.slice(0, dot);
    if (!/^[a-z][a-z0-9_]*:\d+$/.test(componentKey)) return null;
    return {componentKey, field: field.slice(dot + 1)};
}

function isBluetoothSourceComponent(componentKey: string): boolean {
    return (
        componentKey.startsWith('bthomedevice:') ||
        componentKey.startsWith('bthomesensor:') ||
        componentKey.startsWith('bthomecontrol:') ||
        componentKey.startsWith('blutrv:')
    );
}
