import {tuning} from '@platform/config';
import {
    isSecretName,
    redactSecretsInText,
    stripUrlUserinfo
} from '@platform/config/utils/configRedact.util';
import {
    exportStatementTimeoutMs,
    withPooledClient
} from '@platform/database/PostgresProvider';
import {redactCredentialUrl} from '@platform/shared/utils/redaction';

import {SECRET_PATHS} from '../../../organization/application/utils/integrationConfig.utils';
import {
    ORGANIZATION_EXPORT_DATASETS,
    sourceJson
} from '../../application/utils/organizationLifecycleExportRepository.util';

import type {ChannelProvider} from '@contracts/channel';
import type {PoolClient, QueryResult} from 'pg';
import type {OrganizationExportAssetSource} from '../../application/types/organizationLifecycleExport.types';
import type {
    OrganizationExportDataset,
    OrganizationExportSnapshot,
    OrganizationExportSnapshotInput
} from '../../application/types/organizationLifecycleExportRepository.types';

export function sanitizeOrganizationExportLine(
    dataset: string,
    line: string
): string {
    const row = JSON.parse(
        line,
        (_key: string, value: unknown, context?: {source: string}) => {
            if (typeof value !== 'number') return value;
            if (!context)
                throw new Error('organization_export_lossless_json_required');
            return sourceJson.rawJSON(context.source);
        }
    ) as Record<string, unknown>;
    if (
        dataset === 'device-events' &&
        (typeof row.field !== 'string' ||
            isSecretName(row.field) ||
            /^(auth|pass|pwd|private_key|ha1|key)$/i.test(row.field))
    ) {
        row.prev = '[REDACTED]';
        row.next = '[REDACTED]';
    }
    if (dataset === 'notification-channels') {
        const paths = SECRET_PATHS[row.provider as ChannelProvider];
        if (!paths)
            throw new Error('organization_export_unknown_channel_provider');
        for (const secretPath of paths) {
            const parts = secretPath.split('.');
            let parent = row.config;
            for (const part of parts.slice(0, -1)) {
                parent =
                    parent && typeof parent === 'object'
                        ? (parent as Record<string, unknown>)[part]
                        : undefined;
            }
            if (parent && typeof parent === 'object') {
                delete (parent as Record<string, unknown>)[
                    parts[parts.length - 1]
                ];
            }
        }
    }
    const sanitize = (value: unknown, component?: string): unknown => {
        if (typeof value === 'string')
            return redactCredentialUrl(
                stripUrlUserinfo(redactSecretsInText(value))
            );
        if (!value || typeof value !== 'object' || sourceJson.isRawJSON(value))
            return value;
        if (Array.isArray(value))
            return value.map((item) => sanitize(item, component));
        const record = value as Record<string, unknown>;
        return Object.fromEntries(
            Object.entries(record).map(([key, item]) => [
                key,
                isSecretName(key) ||
                /^(auth|pass|pwd|private_key|ha1|ha1_hex|encryption_key_ref)$/i.test(
                    key
                ) ||
                (key === 'key' &&
                    (dataset === 'device-public-configuration' ||
                        /^bthomedevice:[0-9]+$/i.test(component ?? ''))) ||
                (key === 'value' && record.secret === true)
                    ? '[REDACTED]'
                    : sanitize(item, key)
            ])
        );
    };
    return JSON.stringify(sanitize(row));
}

async function setRemainingBudget(
    client: PoolClient,
    deadline: number
): Promise<void> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('organization_export_budget_exceeded');
    await client.query("SELECT set_config('statement_timeout', $1, true)", [
        String(remaining)
    ]);
}

export async function readOrganizationExportSnapshot(
    input: OrganizationExportSnapshotInput
): Promise<OrganizationExportSnapshot> {
    if (!input.organizationId || input.organizationId.length > 120)
        throw new Error('organization_export_invalid_scope');
    const timeout = exportStatementTimeoutMs();
    const chunkRows = tuning.report.streamChunkRows;
    if (!Number.isSafeInteger(chunkRows) || chunkRows < 1 || timeout < 1) {
        throw new Error('organization_export_requires_bounded_settings');
    }
    const deadline = Date.now() + timeout;
    const check = async () => {
        input.signal.throwIfAborted();
        await input.checkAuthority();
        input.signal.throwIfAborted();
    };
    await check();
    return withPooledClient(async (client) => {
        await client.query(
            'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'
        );
        await client.query(
            "SELECT set_config('TimeZone', 'UTC', true), set_config('work_mem', $1, true)",
            [`${tuning.report.queryWorkMemMb}MB`]
        );
        await setRemainingBudget(client, deadline);
        const metadata = await client.query<{
            started_at: string;
            snapshot: string;
        }>(
            'SELECT transaction_timestamp()::TEXT AS started_at, txid_current_snapshot()::TEXT AS snapshot'
        );
        await client.query('SELECT organization.fn_export_assert_scope($1)', [
            input.organizationId
        ]);
        // A deleted device's data is still being purged: export it never.
        const purging = await client.query(
            'SELECT 1 FROM device.list WHERE organization_id = $1 AND purge_due_at IS NOT NULL LIMIT 1',
            [input.organizationId]
        );
        if (purging.rows.length > 0) {
            throw new Error('organization_export_device_purge_pending');
        }
        const counts = {} as Record<OrganizationExportDataset, number>;
        let totalRows = 0;
        for (const dataset of ORGANIZATION_EXPORT_DATASETS) {
            await check();
            await setRemainingBudget(client, deadline);
            await client.query(
                'SELECT organization.fn_export_open_reader($1, $2, $3)',
                [input.organizationId, dataset, input.actorUserId ?? null]
            );
            let count = 0;
            for (;;) {
                await check();
                await setRemainingBudget(client, deadline);
                const page = await client.query<{line: string}>(
                    `FETCH FORWARD ${chunkRows} FROM organization_export_rows`
                );
                if (page.rows.length === 0) break;
                count += page.rows.length;
                totalRows += page.rows.length;
                if (
                    (tuning.report.maxRows > 0 &&
                        totalRows > tuning.report.maxRows) ||
                    (dataset === 'device-identities' &&
                        count > tuning.report.maxDevices)
                ) {
                    throw new Error('organization_export_budget_exceeded');
                }
                await input.consume(
                    dataset,
                    page.rows.map((row) =>
                        sanitizeOrganizationExportLine(dataset, row.line)
                    )
                );
            }
            await client.query('CLOSE organization_export_rows');
            counts[dataset] = count;
        }
        let after: string | null = null;
        for (;;) {
            await check();
            await setRemainingBudget(client, deadline);
            const page: QueryResult<OrganizationExportAssetSource> =
                await client.query<OrganizationExportAssetSource>(
                    'SELECT id, file_path, sha256, size_bytes, kind FROM organization.fn_export_asset_sources($1, $2, $3)',
                    [input.organizationId, after, chunkRows]
                );
            if (page.rows.length === 0) break;
            if (!input.consumeAssets)
                throw new Error('organization_export_asset_sink_required');
            await input.consumeAssets(page.rows);
            after = page.rows[page.rows.length - 1].id;
        }
        let afterReport: number | null = null;
        for (;;) {
            await check();
            await setRemainingBudget(client, deadline);
            const page: QueryResult<OrganizationExportAssetSource> =
                await client.query(
                    'SELECT id, file_path, sha256, size_bytes, kind FROM organization.fn_export_report_sources($1, $2, $3)',
                    [input.organizationId, afterReport, chunkRows]
                );
            if (page.rows.length === 0) break;
            if (!input.consumeAssets)
                throw new Error('organization_export_asset_sink_required');
            await input.consumeAssets(page.rows);
            afterReport = Number(
                page.rows[page.rows.length - 1].id.slice('report-'.length)
            );
        }
        let afterFloorplan: number | null = null;
        for (;;) {
            await check();
            await setRemainingBudget(client, deadline);
            const page: QueryResult<OrganizationExportAssetSource> =
                await client.query(
                    'SELECT id, file_path, sha256, size_bytes, kind FROM organization.fn_export_floorplan_sources($1, $2, $3)',
                    [input.organizationId, afterFloorplan, chunkRows]
                );
            if (page.rows.length === 0) break;
            if (!input.consumeAssets)
                throw new Error('organization_export_asset_sink_required');
            await input.consumeAssets(page.rows);
            afterFloorplan = Number(
                page.rows[page.rows.length - 1].id.slice('floorplan-'.length)
            );
        }
        let afterEmail: number | null = null;
        for (;;) {
            await check();
            await setRemainingBudget(client, deadline);
            const page: QueryResult<{
                id: number;
                sha256: string;
                size_bytes: number;
            }> = await client.query(
                'SELECT id, sha256, size_bytes FROM organization.fn_export_email_sources($1, $2, $3)',
                [input.organizationId, afterEmail, chunkRows]
            );
            if (page.rows.length === 0) break;
            for (const asset of page.rows) {
                if (!input.consumeEmailAsset)
                    throw new Error('organization_export_email_sink_required');
                async function* chunks(): AsyncIterable<Buffer> {
                    for (
                        let offset = 1;
                        offset <= asset.size_bytes;
                        offset += 64 * 1024
                    ) {
                        await check();
                        await setRemainingBudget(client, deadline);
                        const result = await client.query<{bytes: Buffer}>(
                            'SELECT organization.fn_export_email_chunk($1, $2, $3, $4) AS bytes',
                            [input.organizationId, asset.id, offset, 64 * 1024]
                        );
                        const bytes = result.rows[0]?.bytes;
                        if (
                            !Buffer.isBuffer(bytes) ||
                            bytes.length !==
                                Math.min(
                                    64 * 1024,
                                    asset.size_bytes - offset + 1
                                )
                        ) {
                            throw new Error(
                                'organization_export_email_changed'
                            );
                        }
                        yield bytes;
                    }
                }
                await input.consumeEmailAsset(
                    {...asset, id: `email-${asset.id}`},
                    chunks()
                );
            }
            afterEmail = page.rows[page.rows.length - 1].id;
        }
        await check();
        await setRemainingBudget(client, deadline);
        return {
            startedAt: metadata.rows[0].started_at,
            snapshot: metadata.rows[0].snapshot,
            isolation: 'repeatable-read',
            timezone: 'UTC',
            datasets: counts
        };
    });
}

// These contracts describe the explicit export projections, independent of table evolution.
export const ORGANIZATION_EXPORT_FIELD_CONTRACTS: Record<
    OrganizationExportDataset,
    string
> = {
    'device-events':
        'ts:timestamptz received_ts:timestamptz device_id:int4 shelly_id:varchar organization_id:varchar component:varchar field:varchar prev:jsonb next:jsonb kind:varchar source:varchar',
    'logical-meter-meaning-reviews':
        'id:text organization_id:varchar meter_id:text expected_revision:text effective_from:timestamptz proposed_role:varchar proposed_kind_id:text source_reference:varchar current_meaning:jsonb impact_snapshot:jsonb eligible:bool ineligibility_reasons:jsonb status:varchar requested_by:varchar requested_at:timestamptz applied_revision:text applied_by:varchar applied_at:timestamptz',
    'credential-reveal-audit':
        'id:text tenant_id:varchar actor_id:text device_id:text logical_device_id:int4 revealed_at:timestamptz justification:text',
    'lifecycle-requests':
        'id:uuid organization_id:varchar kind:text scope_version:int4 state:text requested_by:text requested_at:timestamptz cancelled_by:text cancelled_at:timestamptz',
    'lifecycle-request-events':
        'id:uuid organization_id:varchar request_id:uuid actor_id:text action:text occurred_at:timestamptz',

    organization:
        'id:varchar name:varchar display_name:varchar timezone_default:varchar locale_default:varchar currency_default:varchar unit_system_default:varchar country_code:varchar brand_initials:varchar brand_color:varchar metadata:jsonb created_at:timestamptz updated_at:timestamptz',
    locations:
        'id:int4 organization_id:varchar name:varchar kind:varchar parent_location_id:int4 sort_order:int4 timezone:varchar address:jsonb location_code:varchar geo:jsonb country_code:varchar region_code:varchar currency:varchar regulatory_zone:varchar site_type:varchar building_type:varchar room_type:varchar operational_tier:varchar access_procedure:varchar energy_certification:varchar floor_number:int4 floor_count:int4 gross_floor_area:text year_built:int4 capacity:int4 room_number:varchar compliance_tags:_text operating_hours:jsonb primary_contact:jsonb emergency_contact:jsonb environmental_setpoint:jsonb custom_fields:jsonb metadata:jsonb created_at:timestamptz updated_at:timestamptz',
    groups: 'id:int4 organization_id:varchar name:varchar description:varchar parent_group_id:int4 group_type:varchar membership_mode:varchar kind:text is_legacy:bool revision:text image_asset_id:uuid metadata:jsonb visual_json:jsonb created_at:timestamptz updated_at:timestamptz',
    tags: 'id:int4 organization_id:varchar key:varchar name:varchar description:varchar color:varchar icon:varchar metadata:jsonb image_asset_id:uuid created_at:timestamptz updated_at:timestamptz',
    'group-memberships':
        'organization_id:varchar group_id:int4 subject_type:varchar subject_id:varchar device_id:int4 entity_suffix:varchar created_at:timestamptz',
    'tag-assignments':
        'organization_id:varchar tag_id:int4 subject_type:varchar subject_id:varchar device_id:int4 entity_suffix:varchar created_at:timestamptz',
    'location-assignments':
        'organization_id:varchar location_id:int4 subject_type:varchar subject_id:varchar device_id:int4 entity_suffix:varchar selected_entity_keys:_varchar created_at:timestamptz updated_at:timestamptz',
    'kind-definitions':
        'id:text organization_id:varchar slug:text display_name:text description:text category:text icon:text applies_to:text metadata_schema:jsonb metrics:jsonb sort_order:int4 created_at:timestamptz updated_at:timestamptz',
    personas:
        'id:uuid tenant_id:varchar key:text name:text description:text is_system_managed:bool statements:jsonb version:int4 created_at:timestamptz updated_at:timestamptz',
    'user-groups':
        'id:uuid tenant_id:varchar name:text description:text parent_group_id:uuid created_at:timestamptz',
    'user-group-memberships':
        'group_id:uuid user_id:text added_at:timestamptz added_by:text',
    assignments:
        'id:uuid tenant_id:varchar subject_type:text subject_id:text persona_id:uuid scope:jsonb created_at:timestamptz created_by:text reason:text comment:text expires_at:timestamptz',
    'assignment-device-scope':
        'assignment_id:uuid tenant_id:varchar device_id:int4',
    'device-identities':
        'id:int4 organization_id:varchar external_id:varchar kind:varchar catalog_kind:text control_access:int2 image_asset_id:uuid cost_center:varchar visual_json:jsonb deleted_at:timestamptz security_model:text transport:text risk_level:text last_seen:timestamptz access_changed_at:timestamptz credential_proven_at:timestamptz created:timestamptz updated:timestamptz',
    'floor-plan-assets':
        'id:text location_id:int4 source_url:text file:text sha256:text size_bytes:text content_type:text',
    'device-public-configuration':
        'device_id:int4 organization_id:varchar capabilities:jsonb methods:jsonb entities:jsonb source:jsonb info:jsonb settings:jsonb derived_profile:jsonb status:jsonb',
    'virtual-device-profiles':
        'id:uuid organization_id:varchar key:varchar name:varchar version:int4 roles_json:jsonb metadata:jsonb created_at:timestamptz updated_at:timestamptz deleted_at:timestamptz',
    'virtual-devices':
        'device_list_id:int4 organization_id:varchar kind:varchar name:varchar type_key:varchar category_key:varchar profile_id:uuid image_asset_id:uuid location_id:int4 visual_json:jsonb metadata:jsonb enabled:bool revision:text created_at:timestamptz updated_at:timestamptz deleted_at:timestamptz',
    'virtual-bindings':
        'id:uuid organization_id:varchar virtual_device_list_id:int4 role_key:varchar source_device_list_id:int4 source_external_id:varchar source_component_key:varchar source_dynamic_category:varchar mode:varchar transform_json:jsonb value_type:varchar writable:bool required:bool unit:varchar visual_json:jsonb effective_from:timestamptz effective_to:timestamptz source_snapshot_json:jsonb role_metadata_json:jsonb created_by:varchar created_at:timestamptz retired_by:varchar retired_reason:varchar',
    'device-status':
        'ts:timestamptz device_id:int4 value:text prev_value:text field_group:varchar field:varchar',
    'energy-raw':
        'ts:timestamptz device_id:int4 channel:int2 val:text phase:varchar tag:varchar domain:varchar classifier_source:varchar source:varchar commodity:varchar electrical_source:varchar sample_period:int4',
    'energy-15min':
        'bucket:timestamptz device_id:int4 phase:varchar channel:int2 tag:varchar domain:varchar sum_val:text sample_count:text min_val:text max_val:text commodity:varchar electrical_source:varchar source_kind:varchar source_expiry_id:text minute_mask:int4 minute_vals:_float4',
    'sensor-15min':
        'bucket:timestamptz device_id:int4 source:varchar kind:varchar channel:int2 sum_val:text sample_count:text min_val:text max_val:text',
    'sensor-events':
        'ts:timestamptz device_id:int4 source:varchar kind:varchar channel:int2 state:int2 observation:text',
    'visual-assets':
        'id:uuid organization_id:varchar file:text sha256:bpchar content_type:varchar size_bytes:int4 label:varchar uploaded_by:varchar context:varchar created:timestamptz',
    'blu-devices':
        'device_list_id:int4 organization_id:varchar stable_id:varchar ble_address:varchar product_name:varchar model_id:varchar source_components_json:jsonb capability:varchar created_at:timestamptz updated_at:timestamptz deleted_at:timestamptz visual_json:jsonb image_asset_id:uuid',
    'blu-transports':
        'id:uuid blu_device_list_id:int4 organization_id:varchar mode:varchar is_primary:bool can_write:bool shelly_device_list_id:int4 host_adapter_id:varchar assistant_device_list_id:int4 serial_port_ref:varchar enabled:bool key_distributed_at:timestamptz last_seen_at:timestamptz last_rssi:int4 created_at:timestamptz updated_at:timestamptz',
    'blu-transport-components':
        'transport_id:uuid component_key:varchar position:int4 component_json:jsonb',
    'blu-provenance':
        'id:text blu_device_list_id:int4 component_key:varchar transport_id:uuid rssi:int4 received_at:timestamptz source_payload_json:jsonb',
    'blu-key-events':
        'id:uuid blu_device_list_id:int4 organization_id:varchar event_type:varchar transport_id:uuid actor_id:varchar reason:varchar created_at:timestamptz',
    'virtual-binding-events':
        'id:uuid binding_id:uuid virtual_device_list_id:int4 event_type:varchar old_source_json:jsonb new_source_json:jsonb actor_id:varchar reason:varchar created_at:timestamptz',
    'virtual-provenance':
        'id:text ts:timestamptz organization_id:varchar virtual_device_list_id:int4 binding_id:uuid role_key:varchar source_device_list_id:int4 source_external_id:varchar source_component_key:varchar source_ts:timestamptz created_at:timestamptz',
    'virtual-projected-samples':
        'id:text ts:timestamptz organization_id:varchar virtual_device_list_id:int4 binding_id:uuid role_key:varchar series:varchar field:varchar value:jsonb prev_value:jsonb source_device_list_id:int4 source_external_id:varchar source_component_key:varchar source_ts:timestamptz created_at:timestamptz',
    'virtual-metadata':
        'organization_id:varchar host_shelly_id:varchar component_key:varchar glyph:varchar color:varchar gradient:jsonb promoted_at:timestamptz image_path:uuid created:timestamptz updated:timestamptz measurement:jsonb host_device_id:int4',
    'device-serves':
        'id:text organization_id:text source_device_id:text target_kind:text target_id:text relation:text weight:text created_at:timestamptz updated_at:timestamptz source_device_ref:int4 target_device_ref:int4',
    'group-serves':
        'id:text organization_id:text source_group_id:int4 target_kind:text target_id:text relation:text weight:text created_at:timestamptz updated_at:timestamptz',
    'hardware-replacements':
        'id:text organization_id:varchar old_device_id:int4 new_device_id:int4 old_external_id:varchar new_external_id:varchar confirmed_by:varchar compatibility:varchar mapping:jsonb created_at:timestamptz binding_mapping:jsonb',
    'retired-identities':
        'external_id:varchar organization_id:varchar device_id:int4 retired_at:timestamptz reason:varchar',
    'energy-1h':
        'bucket:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 commodity:varchar electrical_source:varchar sum_val:text sample_count:text min_val:text max_val:text',
    'energy-1d':
        'bucket:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 commodity:varchar electrical_source:varchar sum_val:text sample_count:text min_val:text max_val:text',
    'energy-1mo':
        'bucket:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 commodity:varchar electrical_source:varchar sum_val:text sample_count:text min_val:text max_val:text',
    'energy-cost-days':
        'device:int4 channel:int2 day_start:timestamptz day_end:timestamptz zone:varchar state:int2 import_tariff_id:int4 export_tariff_id:int4 first_bucket:timestamptz bucket_rows:int4 returned_rows:int4 consumption:text returned:text cost:text day_cost:text night_cost:text export_credit:text built_at:timestamptz',
    'energy-cost-log': 'id:text device:int4 day:date',
    'energy-total-log': 'id:text device:int4 day:date logged_at:timestamptz',
    'energy-lifetime':
        'device:int4 channel:int2 tag:varchar last_value_wh:text lifetime_offset_wh:text last_seen_ts:timestamptz last_reset_ts:timestamptz reset_count:int4 domain:varchar commodity:varchar electrical_source:varchar',
    'energy-counter-readings':
        'bucket:timestamptz device:int4 channel:int2 meter_id:varchar meter_ts:timestamptz received_at:timestamptz act_wh:text act_ret_wh:text',
    'energy-gaps':
        'device:int4 channel:int4 gap_from:timestamptz gap_to:timestamptz reported_at:timestamptz',
    'energy-incomplete-ranges':
        'id:text device:int4 channel:int4 kind:varchar tag:varchar range_from:timestamptz range_to:timestamptz expected_wh:text stored_wh:text detected_at:timestamptz resolved_at:timestamptz reason:varchar',
    'energy-held-records':
        'id:text device:int4 channel:int2 tag:varchar domain:varchar phase:varchar ts:timestamptz val:text sample_period:int4 source:varchar pull_from:text reason:varchar held_at:timestamptz',
    'energy-completeness':
        'device:int4 channel:int4 scanned_to:timestamptz counter_checked_to:timestamptz counter_day_checked_to:timestamptz meter_checked_at:timestamptz',
    'energy-sync':
        'device:int4 channel:int4 created:text recorded:tstzmultirange history_sealed_at:timestamptz period:int4 period_at:timestamptz closed_to:timestamptz',
    'energy-rollup-dirty':
        'id:text bucket:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 first_dirty:timestamptz last_dirty:timestamptz blocked_at:timestamptz blocked_reason:text abandoned_at:timestamptz ready_at:timestamptz',
    'energy-rollup-abandoned':
        'id:text bucket:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 blocked_reason:text first_dirty:timestamptz blocked_at:timestamptz correction_window:interval abandoned_at:timestamptz',
    'energy-held-evidence':
        'abandoned_id:text ts:timestamptz device:int4 tag:varchar domain:varchar phase:varchar channel:int2 val:text source:varchar sample_period:int4 commodity:varchar electrical_source:varchar',
    'energy-power-peaks': 'device:int4 bucket:timestamptz peak_w:text',
    'energy-classifications':
        'device:int4 component_key:varchar tag:varchar domain:varchar channel:int2 classifier_source:varchar declared_at:timestamptz declared_by:varchar',
    'energy-classification-history':
        'ts:timestamptz device:int4 component_key:varchar who:varchar old_tag:varchar old_domain:varchar new_tag:varchar new_domain:varchar source:varchar',
    'logical-meters':
        'id:text organization_id:varchar name:varchar utility_type:varchar role:varchar kind_id:text phase_mode:varchar aggregation_mode:varchar parent_meter_id:text group_id:int4 location_id:int4 cost_center:varchar virtual_formula:jsonb origin:varchar created_at:timestamptz updated_at:timestamptz energy_source:text',
    'logical-meter-points':
        'id:text logical_meter_id:text device:int4 component_key:varchar channel:int2 phase:varchar tag:varchar electrical_domain:varchar direction_hint:varchar current_type:varchar',
    'logical-meter-history':
        'id:text organization_id:varchar meter_id:text revision:text effective_from:timestamptz effective_to:timestamptz role:varchar kind_id:text change_source:varchar source_reference:varchar changed_by:varchar created_at:timestamptz',
    'meter-connections':
        'id:text organization_id:varchar meter_id:text from_node:varchar to_node:varchar positive_direction:varchar created_at:timestamptz',
    'energy-sources':
        'id:text organization_id:varchar slug:text display_name:text description:text attributes:jsonb created_at:timestamptz',
    tariffs:
        'id:int4 organization_id:varchar name:varchar currency:varchar timezone:varchar billing_day:int2 kind:varchar standing_charge:text standing_charge_period:varchar vat_pct:text demand_rate:text created:timestamptz updated:timestamptz demand:jsonb effective_from:date effective_to:date source_reference:varchar blocks:jsonb taxes:jsonb commodity:varchar billed_unit:varchar',
    'tariff-assignments':
        'id:int4 organization_id:varchar tariff_id:int4 scope_level:varchar dashboard_id:int4 device_external_id:varchar channel:int2 device_id:int4 location_id:int4',
    'tariff-export-assignments':
        'id:int4 organization_id:varchar tariff_id:int4 scope_level:varchar dashboard_id:int4 location_id:int4 device_id:int4 channel:int2',
    'tariff-components':
        'id:text organization_id:varchar tariff_id:int4 code:varchar name:varchar sequence:int4 charge_type:varchar charge_class:varchar basis:varchar rate:text applies_to:_varchar taxable:bool effective_from:date effective_to:date source_reference:text',
    'tariff-charge-classes':
        'organization_id:varchar key_name:varchar display_name:varchar',
    'tariff-seasons': 'id:int4 tariff_id:int4 start_md:bpchar end_md:bpchar',
    'tariff-windows':
        'id:int4 season_id:int4 days_mask:int2 start_time:time end_time:time price:text band:varchar',
    'tariff-live-prices': 'tariff_id:int4 ts:timestamptz price:text',
    'tariff-live-sources':
        'tariff_id:int4 mode:varchar provider:varchar created:timestamptz updated:timestamptz',
    'energy-cost-price-log': 'id:text tariff_id:int4 from_ts:timestamptz',
    'bill-actuals':
        'id:text organization_id:varchar period_start:date period_end:date actual_cost:text currency:varchar created_at:timestamptz updated_at:timestamptz utility_account_id:varchar meter_identifier:varchar service_point_identifier:varchar',
    'emission-factors':
        'id:text organization_id:varchar commodity:varchar billed_unit:varchar region:varchar accounting_basis:varchar emissions_scope:varchar factor_kg_per_unit:text effective_from:timestamptz effective_to:timestamptz source_reference:text revision:int4 created_at:timestamptz',
    'carbon-prices':
        'id:text organization_id:varchar name:varchar price_type:varchar applies_to_scope:varchar currency:varchar amount_per_tonne:text effective_from:timestamptz effective_to:timestamptz source_reference:text revision:int4 created_at:timestamptz',
    'gas-calorific-values':
        'id:text organization_id:varchar pricing_zone_id:text gas_day:date value:text unit:varchar weighting:varchar rounding_rule:varchar revision:int4 published_at:timestamptz source_reference:text created_at:timestamptz',
    'gas-profiles':
        'id:text organization_id:varchar device_id:int4 channel:int2 pricing_zone_id:text metered_unit:varchar billed_unit:varchar volume_state:varchar correction_mode:varchar correction_factor:text metric_factor:text energy_divisor:text effective_from:date effective_to:date source_reference:text revision:int4 created_at:timestamptz unit_override_reason:text',
    'gas-pricing-zones':
        'id:text organization_id:varchar name:varchar zone_kind:varchar external_code:varchar timezone:varchar day_boundary:time',
    'pool-policies':
        'organization_id:varchar pool_id:varchar site_id:text policy:jsonb created_at:timestamptz updated_at:timestamptz',
    'pool-register':
        'organization_id:varchar site_id:text pool_id:varchar register_date:date entry:varchar value:jsonb accepted_by:varchar accepted_at:timestamptz',
    'baseline-exclusions':
        'id:text organization_id:varchar from_day:date to_day:date reason:varchar created_by:varchar created_at:timestamptz',
    'baseline-change-points':
        'organization_id:varchar scope_type:varchar device:int4 channel:int2 tag:varchar state:varchar direction:varchar changed_on:date cusum_value:text residual_days:int4 detected_at:timestamptz',
    'baseline-residuals':
        'organization_id:varchar scope_type:varchar device:int4 channel:int2 tag:varchar local_day:date z_median:text bucket_count:int4 computed_at:timestamptz',
    baselines:
        'organization_id:varchar scope_type:varchar device:int4 channel:int2 tag:varchar hour_of_week:int2 bin_scheme:varchar p25_val:text median_val:text p75_val:text sample_count:int4 weeks_observed:int2 first_seen_day:date window_from_day:date excluded_days:int2 timezone:varchar window_days:int2 computed_at:timestamptz',
    'temperature-baselines':
        'organization_id:varchar scope_type:varchar device:int4 channel:int2 tag:varchar temp_band:varchar hour_of_week:int2 bin_scheme:varchar p25_val:text median_val:text p75_val:text sample_count:int4 weeks_observed:int2 band_min_val:text band_max_val:text temp_device:int4 temp_source:varchar first_seen_day:date window_from_day:date excluded_days:int2 timezone:varchar window_days:int2 computed_at:timestamptz',
    dashboards:
        'id:int4 created:timestamptz updated:timestamptz name:varchar group_id:int4 dashboard_type:varchar organization_id:varchar location_id:int4 tag_id:int4 is_default:bool owner_user_id:varchar',
    'dashboard-items':
        'id:int4 dashboard:int4 order:int4 size:varchar kind:varchar mobile_layout:jsonb device_id:int4 entity_sub_id:varchar group_id:int4 location_id:int4 tag_id:int4 action_id:int4 widget_kind:varchar widget_config:jsonb grid_x:int4 grid_y:int4 grid_w:int4 grid_h:int4',
    'dashboard-settings':
        'id:int4 dashboard_id:int4 tariff:text currency:varchar default_range:varchar refresh_interval:int4 enabled_metrics:jsonb chart_settings:jsonb created:timestamptz updated:timestamptz tariff_mode:varchar day_rate:text night_rate:text day_start:time day_end:time tariff_timezone:text tariff_windows:jsonb tariff_weekend_override:jsonb tariff_holidays:jsonb emission_factor_g_per_kwh:text emission_factor_mbm_g_per_kwh:text co2_budget_kg:text tariff_id:int4 peak_device_ids:jsonb pv_mode:varchar pv_grid_refs:jsonb pv_generation_refs:jsonb',
    'dashboard-templates':
        'id:text organization_id:varchar key:varchar label:varchar description:text dashboard_type:varchar seed:jsonb is_builtin:bool created_at:timestamptz updated_at:timestamptz',
    'dashboard-actions':
        'id:int4 name:varchar udf:jsonb organization_id:varchar',
    'dashboard-device-refs':
        'id:text organization_id:varchar dashboard_id:int4 role:text ordinal:int4 device_id:int4 channel:int4',
    'dashboard-ref-state':
        'dashboard_id:int4 peak_is_set:bool pv_grid_is_set:bool pv_generation_is_set:bool',
    'report-templates':
        'id:uuid organization_id:varchar name:text description:text kind:text params:jsonb sections_enabled:_text created_by:varchar created_at:timestamptz updated_at:timestamptz',
    'report-selectors':
        'organization_id:varchar template_id:uuid selector:text',
    'report-device-refs':
        'organization_id:varchar template_id:uuid selector:text ordinal:int4 device_id:int4',
    'report-configs':
        'id:int4 report_type:varchar params:jsonb created:timestamptz updated:timestamptz organization_id:varchar name:varchar',
    'report-instances':
        'id:int4 report_config_id:int4 timestamp:timestamptz file:text',
    'audit-log':
        'id:int4 ts:timestamptz event_type:varchar username:varchar shelly_id:varchar method:varchar success:bool shelly_ids:_text organization_id:varchar device_id:int4 device_ids:_int4 actor_user_id:varchar agent_key_id:varchar correlation_id:varchar provider_support:bool',
    'authz-audit':
        'id:uuid tenant_id:varchar actor_id:text action:text target_type:text target_id:text created_at:timestamptz',
    'event-journal':
        'id:text organization_id:varchar event_type:varchar resource_kind:varchar resource_id:varchar job_id:varchar device_ids:_varchar job_kind:varchar user_id:varchar occurred_at:timestamptz',
    'dashboard-activity':
        'id:text dashboard_id:int4 organization_id:varchar actor_user_id:varchar event_kind:varchar occurred_at:timestamptz',
    'backup-jobs':
        'id:uuid tenant_id:varchar mode:varchar status:varchar created_at:timestamptz started_at:timestamptz finished_at:timestamptz created_by:varchar control_state:varchar cancel_requested_at:timestamptz',
    'firmware-jobs':
        'id:uuid tenant_id:varchar mode:varchar status:varchar created_at:timestamptz started_at:timestamptz finished_at:timestamptz created_by:varchar control_state:varchar cancel_requested_at:timestamptz',
    'credential-jobs':
        'id:uuid tenant_id:varchar mode:text status:text created_at:timestamptz started_at:timestamptz finished_at:timestamptz created_by:text control_state:varchar cancel_requested_at:timestamptz',
    'certificate-jobs':
        'id:uuid tenant_id:varchar certificate_id:uuid slot:text status:text created_at:timestamptz started_at:timestamptz finished_at:timestamptz created_by:text control_state:varchar cancel_requested_at:timestamptz',
    'backup-units':
        'id:int4 job_id:uuid tenant_id:varchar device_id:varchar backup_id:varchar status:varchar phase:varchar picked_up_at:timestamptz finished_at:timestamptz logical_device_id:int4 execution_id:uuid dispatch_state:varchar outcome_state:varchar',
    'firmware-units':
        'id:int4 job_id:uuid tenant_id:varchar device_id:varchar status:varchar phase:varchar progress_percent:int4 previous_version:varchar previous_fw_id:varchar final_version:varchar final_fw_id:varchar picked_up_at:timestamptz finished_at:timestamptz logical_device_id:int4 execution_id:uuid dispatch_state:varchar outcome_state:varchar',
    'certificate-pushes':
        'id:text job_id:uuid certificate_id:uuid device_id:text slot:text status:text applied_at:timestamptz requires_reboot:bool retry_count:int4 tenant_id:varchar picked_up_at:timestamptz logical_device_id:int4 execution_id:uuid dispatch_state:varchar outcome_state:varchar finished_at:timestamptz',
    'credential-pushes':
        'id:text job_id:uuid device_id:text status:text applied_at:timestamptz retry_count:int4 tenant_id:varchar picked_up_at:timestamptz logical_device_id:int4 execution_id:uuid dispatch_state:varchar outcome_state:varchar finished_at:timestamptz',
    certificates:
        'id:uuid tenant_id:varchar name:text kind:text pem:text fingerprint_sha256:varchar subject_cn:text issuer_cn:text sans:_text key_algo:text chain_depth:int4 basic_constraints_ca:bool not_before:timestamptz not_after:timestamptz slot_compat:_text device_compatible:bool incompat_reasons:_text source:text created_at:timestamptz created_by:text last_used_at:timestamptz superseded_by:uuid metadata:jsonb tags:_text',
    'ingress-identities':
        'id:uuid organization_id:varchar subject_type:text subject_id:text display_name:text security_model:text transport:text risk_level:text status:text expected_external_id:text reported_external_ids:_text last_seen_at:timestamptz created_at:timestamptz updated_at:timestamptz scope_kind:text scope_ref:text',
    'ingress-connections':
        'id:uuid organization_id:varchar identity_id:uuid credential_id:uuid reported_external_id:text observed_transport:text result:text reason_code:text remote_address_hash:text user_agent:text created_at:timestamptz disconnected_at:timestamptz disconnect_reason:text',
    'ingress-rejections':
        'id:uuid organization_id:varchar identity_id:uuid credential_id:uuid waiting_room_id:uuid reason_code:text severity:text reported_external_id:text observed_transport:text created_at:timestamptz resolved_at:timestamptz resolved_by:text resolution_note:text',
    'ingress-rotation-jobs':
        'id:uuid organization_id:varchar batch_id:uuid identity_id:uuid old_credential_id:uuid new_credential_id:uuid state:text error_code:text claimed_at:timestamptz sent_at:timestamptz created_by:text created_at:timestamptz updated_at:timestamptz',
    'ingress-waiting-room':
        'id:uuid organization_id:varchar state:text reported_external_id:text observed_transport:text security_model:text risk_level:text profile_id:text first_seen_at:timestamptz last_seen_at:timestamptz attempt_count:int4 approved_identity_id:uuid approved_at:timestamptz rejected_at:timestamptz rejection_reason:text trusted_ca:bool enrollment_token_id:uuid',
    'ingress-credentials':
        'id:uuid organization_id:varchar identity_id:uuid credential_type:text state:text certificate_id:uuid certificate_fingerprint:text not_before:timestamptz not_after:timestamptz last_used_at:timestamptz created_at:timestamptz updated_at:timestamptz',
    'private-automations':
        'id:uuid tenant_id:varchar owner_user_id:varchar owner_credential_id:varchar name:varchar device_ids:_text schedule_json:jsonb method:varchar params_json:jsonb deployment_state:varchar execution_state:varchar flow_id:varchar revision:text created_at:timestamptz updated_at:timestamptz',
    'private-automation-invocations':
        'automation_id:uuid invocation_id:varchar status:varchar created_at:timestamptz completed_at:timestamptz',
    'alert-rules':
        'id:int4 organization_id:varchar name:varchar kind:varchar enabled:bool severity:varchar scope:jsonb dedupe_window_sec:int4 cooldown_sec:int4 owner_user_id:varchar summary_template:text message_template:text auto_resolve:bool config:jsonb created_at:timestamptz updated_at:timestamptz group_by:_text delivery_mode:varchar digest_window_minutes:int4 runbook_url:varchar condition_family:varchar condition_subkind:varchar labels_template:jsonb template_id:int4 deleted_at:timestamptz active_window:jsonb trigger_once:bool',
    'alert-rule-templates':
        'id:int4 template_key:varchar category:varchar label:varchar description:text kind:varchar severity:varchar scope:jsonb config:jsonb dedupe_window_sec:int4 cooldown_sec:int4 summary_template:text message_template:text auto_resolve:bool created_at:timestamptz organization_id:varchar author_user_id:varchar updated_at:timestamptz active_window:jsonb available:bool unavailable_reason:text',
    'alert-device-scope': 'organization_id:varchar rule_id:int4 device_id:int4',
    'alert-entity-scope':
        'id:text organization_id:varchar rule_id:int4 ordinal:int4 device_id:int4 entity_suffix:varchar virtual_entity_id:varchar',
    'alert-template-device-scope':
        'organization_id:varchar template_id:int4 ordinal:int4 device_id:int4',
    'alert-template-entity-scope':
        'id:text organization_id:varchar template_id:int4 ordinal:int4 device_id:int4 entity_suffix:varchar virtual_entity_id:varchar',
    'destination-groups':
        'id:int4 organization_id:varchar name:varchar description:varchar enabled:bool created_at:timestamptz updated_at:timestamptz',
    'routing-policies':
        'id:text organization_id:varchar parent_policy_id:text name:varchar sort_order:int4 label_matchers:jsonb severity_matchers:jsonb resource_selectors:jsonb contact_points:jsonb grouping_keys:jsonb mute_windows:jsonb runtime_silences:jsonb inhibition_rules:jsonb escalation_stages:jsonb enabled:bool created_at:timestamptz updated_at:timestamptz',
    'on-call-schedules':
        'id:text organization_id:varchar name:varchar timezone:varchar rotation_rules:jsonb overrides:jsonb target:jsonb enabled:bool created_at:timestamptz updated_at:timestamptz',
    'message-templates':
        'id:int4 organization_id:varchar name:varchar description:text bodies:jsonb fallback_text:text created_at:timestamptz updated_at:timestamptz migrated_from_email_template_id:int4',
    'email-templates':
        'id:int4 organization_id:varchar name:varchar description:text subject_template:varchar html_template:text text_template:text attachments:jsonb created_at:timestamptz updated_at:timestamptz',
    'email-assets':
        'id:int4 organization_id:varchar filename:varchar content_type:varchar size_bytes:int4 sha256:bpchar file:text created_at:timestamptz',
    'maintenance-windows':
        'id:text organization_id:varchar scope_type:varchar scope_ids:jsonb starts_at:timestamptz ends_at:timestamptz recurrence_rule:text reason:varchar created_by:varchar created_at:timestamptz updated_at:timestamptz',
    'notification-suppressions':
        'id:text organization_id:varchar channel_type:varchar recipient:varchar recipient_key:varchar reason:varchar provider:varchar provider_message_id:varchar active:bool created_at:timestamptz updated_at:timestamptz last_seen_at:timestamptz',
    'alert-annotations':
        'id:text alert_instance_id:int4 organization_id:varchar author_user_id:varchar body:varchar created_at:timestamptz edited_at:timestamptz author_display_name:varchar',
    'delivery-jobs':
        'id:int4 organization_id:varchar alert_id:int4 inbox_item_id:int4 endpoint_id:int4 state:varchar created_at:timestamptz completed_at:timestamptz attempt_count:int4 processing_started_at:timestamptz',
    'delivery-groups':
        'id:text organization_id:varchar rule_id:int4 group_key:jsonb first_alert_at:timestamptz last_alert_at:timestamptz last_notified_at:timestamptz resolved_at:timestamptz state:text member_count:int4',
    'delivery-recipient-audit':
        'id:text organization_id:text alert_id:text rule_id:text channel_id:text channel_kind:text recipient_hash:text recipient_raw:text raw_expires_at:timestamptz outcome:text provider:text provider_msg_id:text error_code:text severity:text sent_at:timestamptz',
    'provider-receipts':
        'id:text organization_id:varchar endpoint_id:int4 provider:varchar kind:varchar provider_message_id:varchar recipient:varchar occurred_at:timestamptz raw_event_type:varchar created_at:timestamptz',
    'inbox-items':
        'id:int4 organization_id:varchar user_id:varchar kind:varchar state:varchar alert_id:int4 source_subject_type:varchar source_subject_id:varchar title:varchar message:text available_actions:jsonb created_at:timestamptz read_at:timestamptz',
    'digest-items':
        'id:text organization_id:varchar user_id:varchar kind:varchar alert_id:int4 source_subject_type:varchar source_subject_id:varchar title:varchar message:text severity:varchar flush_after:timestamptz created_at:timestamptz consumed_at:timestamptz',
    'budget-fires':
        'organization_id:varchar rule_id:int4 period_start:timestamptz threshold_bps:int4 actual_cost:text budget_amount:text currency:varchar fired_at:timestamptz',
    'system-email':
        'organization_id:varchar enabled:bool from_address:varchar from_name:varchar verification_status:varchar last_verified_at:timestamptz last_failure_at:timestamptz created_at:timestamptz updated_at:timestamptz',
    'notification-channels':
        'id:int4 organization_id:varchar provider:varchar name:varchar enabled:bool config:jsonb last_test_at:timestamptz last_test_status:varchar last_delivery_at:timestamptz last_delivery_status:varchar created_at:timestamptz updated_at:timestamptz consecutive_failures:int4 last_success_at:timestamptz last_failure_at:timestamptz auto_disabled_at:timestamptz disable_reason:varchar quiet_hours_start:int4 quiet_hours_end:int4 quiet_hours_tz:varchar endpoint_mode:varchar',
    'alert-instances':
        'id:int4 organization_id:varchar rule_id:int4 rule_kind:varchar state:varchar severity:varchar source_subject_type:varchar source_subject_id:varchar title:varchar message:text active_since:timestamptz last_triggered_at:timestamptz acknowledged_at:timestamptz acknowledged_by_user_id:varchar acknowledged_by_display_name:varchar resolved_at:timestamptz silenced_until:timestamptz silence_reason:text notifications_created_count:int4 delivery_jobs_created_count:int4 ack_comment:varchar last_notified_at:timestamptz fingerprint:varchar labels:jsonb source_device_id:int4 source_entity_suffix:varchar source_location_id:int4 resolved_by_user_id:varchar resolved_by_display_name:varchar silenced_by_user_id:varchar silenced_by_display_name:varchar',
    'alert-template-scope-state':
        'template_id:int4 device_scope_is_set:bool entity_scope_is_set:bool',
    'alert-destination-channels':
        'rule_id:int4 channel_id:int4 created_at:timestamptz',
    'alert-destination-groups':
        'rule_id:int4 destination_group_id:int4 created_at:timestamptz',
    'destination-group-members':
        'destination_group_id:int4 member_type:varchar member_id:varchar created_at:timestamptz',
    'alert-transitions':
        'id:int4 alert_id:int4 action:varchar actor_user_id:varchar actor_display_name:varchar data:jsonb created_at:timestamptz',
    'delivery-attempts':
        'id:int4 job_id:int4 endpoint_id:int4 state:varchar attempted_at:timestamptz http_status:int4 provider_code:varchar',
    'delivery-group-members':
        'group_id:text alert_id:int4 endpoint_id:int4 added_at:timestamptz',
    'tariff-component-history':
        'organization_id:varchar tariff_id:int4 code:varchar name:varchar sequence:int4 charge_type:varchar charge_class:varchar basis:varchar rate:text applies_to:_varchar taxable:bool effective_from:date effective_to:date source_reference:text archived_at:timestamptz',
    'tariff-export-assignment-history':
        'id:text organization_id:varchar tariff_id:int4 scope_level:varchar dashboard_id:int4 location_id:int4 device_id:int4 channel:int2 archived_at:timestamptz'
};

export function organizationExportDatasetSchema(
    dataset: string
): Record<string, unknown> {
    if (dataset === 'provider-authorizations') {
        const members = organizationExportDatasetSchema('members-human');
        const roles = (
            members.properties as Record<string, Record<string, unknown>>
        ).authorizations;
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: 'urn:shelly:fleet:organization-export:1:provider-authorizations',
            ...(roles.items as Record<string, unknown>)
        };
    }
    if (dataset === 'backup-public-content')
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: 'urn:shelly:fleet:organization-export:1:backup-public-content',
            type: 'object',
            properties: {
                backup_id: {type: 'string'},
                member: {type: 'string'},
                section: {type: 'string'},
                format: {enum: ['json', 'javascript']},
                content: {}
            },
            required: ['backup_id', 'member', 'section', 'format', 'content'],
            additionalProperties: false
        };
    if (dataset === 'backup-metadata')
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: 'urn:shelly:fleet:organization-export:1:backup-metadata',
            type: 'object',
            properties: {
                ...Object.fromEntries(
                    [
                        'id',
                        'organizationId',
                        'name',
                        'deviceName',
                        'model',
                        'app',
                        'fwVersion',
                        'createdDateKey',
                        'contentsSummary',
                        'source',
                        'archiveSha256'
                    ].map((key) => [key, {type: 'string'}])
                ),
                ...Object.fromEntries(
                    ['createdAt', 'importedAt', 'fileSize'].map((key) => [
                        key,
                        {type: 'number'}
                    ])
                ),
                device: {
                    type: 'object',
                    properties: {
                        id: {type: ['number', 'null']},
                        external_id: {type: 'string'}
                    },
                    additionalProperties: false
                },
                contents: {
                    type: 'object',
                    additionalProperties: {type: 'boolean'}
                },
                groupIds: {type: 'array', items: {type: 'integer'}},
                groupNames: {type: 'array', items: {type: 'string'}},
                importedBy: {
                    type: 'object',
                    properties: {
                        userId: {type: 'string'},
                        username: {type: 'string'}
                    },
                    additionalProperties: false
                },
                metadata: {type: 'object'}
            },
            required: ['id', 'organizationId', 'fileSize', 'archiveSha256'],
            additionalProperties: false
        };
    if (dataset === 'file-references')
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: 'urn:shelly:fleet:organization-export:1:file-references',
            type: 'object',
            properties: {sourcePath: {type: 'string'}, file: {type: 'string'}},
            required: ['sourcePath', 'file'],
            additionalProperties: false
        };
    if (dataset === 'file-inventory')
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: 'urn:shelly:fleet:organization-export:1:file-inventory',
            type: 'object',
            properties: {
                id: {type: 'string'},
                path: {type: 'string'},
                bytes: {type: 'integer', minimum: 0},
                sha256: {type: 'string', pattern: '^[0-9a-f]{64}$'},
                sourcePath: {type: 'string'},
                ownerUserId: {type: 'string'},
                source: {
                    enum: [
                        'visual',
                        'report',
                        'floorplan',
                        'postgres-email',
                        'background',
                        'report-image',
                        'profile'
                    ]
                }
            },
            required: ['id', 'path', 'bytes', 'sha256', 'source'],
            additionalProperties: false
        };
    if (dataset === 'members-human' || dataset === 'members-machine')
        return {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $id: `urn:shelly:fleet:organization-export:1:${dataset}`,
            type: 'object',
            properties: {
                ...Object.fromEntries(
                    [
                        'userId',
                        'userName',
                        'email',
                        'firstName',
                        'lastName',
                        'displayName',
                        'state',
                        'description',
                        'createdAt',
                        'updatedAt',
                        'sourceSequence',
                        'organizationId'
                    ].map((name) => [name, {type: 'string'}])
                ),
                kind: {
                    const: dataset === 'members-human' ? 'human' : 'machine'
                },
                emailVerified: {type: 'boolean'},
                profile: {
                    type: 'object',
                    properties: Object.fromEntries(
                        [
                            'givenName',
                            'familyName',
                            'firstName',
                            'lastName',
                            'displayName',
                            'nickName',
                            'avatarUrl',
                            'preferredLanguage',
                            'gender'
                        ].map((name) => [name, {type: 'string'}])
                    ),
                    additionalProperties: false
                },
                phone: {
                    type: 'object',
                    properties: {
                        phone: {type: 'string'},
                        isVerified: {type: 'boolean'}
                    },
                    additionalProperties: false
                },
                metadata: {
                    type: 'object',
                    additionalProperties: {type: 'string'}
                },
                authorizations: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            id: {type: 'string'},
                            project: {
                                type: 'object',
                                properties: {
                                    id: {type: 'string'},
                                    organizationId: {type: 'string'}
                                },
                                required: ['id', 'organizationId'],
                                additionalProperties: false
                            },
                            organization: {
                                type: 'object',
                                properties: {id: {type: 'string'}},
                                required: ['id'],
                                additionalProperties: false
                            },
                            user: {
                                type: 'object',
                                properties: {id: {type: 'string'}},
                                required: ['id'],
                                additionalProperties: false
                            },
                            roles: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {key: {type: 'string'}},
                                    required: ['key'],
                                    additionalProperties: false
                                }
                            }
                        },
                        required: [
                            'id',
                            'project',
                            'organization',
                            'user',
                            'roles'
                        ],
                        additionalProperties: false
                    }
                }
            },
            required: ['userId', 'organizationId', 'kind'],
            additionalProperties: false
        };
    const contract =
        ORGANIZATION_EXPORT_FIELD_CONTRACTS[
            dataset as OrganizationExportDataset
        ];
    if (!contract) throw new Error('organization_export_unknown_schema');
    const properties = Object.fromEntries(
        contract.split(' ').map((field) => {
            const [name, sourceType] = field.split(':');
            const array = sourceType.startsWith('_');
            const scalar = array ? sourceType.slice(1) : sourceType;
            const type = [
                'int2',
                'int4',
                'float4',
                'float8',
                'numeric'
            ].includes(scalar)
                ? 'number'
                : scalar === 'bool'
                  ? 'boolean'
                  : 'string';
            const value =
                scalar === 'jsonb' || scalar === 'json'
                    ? {}
                    : array
                      ? {
                            type: 'array',
                            items: {anyOf: [{type}, {type: 'null'}]}
                        }
                      : {type};
            return [
                name,
                {
                    anyOf: [value, {type: 'null'}, {const: '[REDACTED]'}],
                    description: `Source projection type: ${sourceType}. Explicit null is preserved. Decimal and large integer values projected as text remain exact strings.`
                }
            ];
        })
    );
    return {
        $schema: 'http://json-schema.org/draft-07/schema#',
        $id: `urn:shelly:fleet:organization-export:1:${dataset}`,
        title: dataset,
        schemaVersion: 1,
        type: 'object',
        properties,
        required: Object.keys(properties),
        additionalProperties: false
    };
}
