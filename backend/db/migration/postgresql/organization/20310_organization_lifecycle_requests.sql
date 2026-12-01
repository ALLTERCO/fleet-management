--------------UP
CREATE TABLE IF NOT EXISTS organization.deletion_request (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id varchar(120) NOT NULL REFERENCES organization.profile(id) ON DELETE CASCADE,
    kind text NOT NULL DEFAULT 'organization_deletion' CHECK (kind = 'organization_deletion'),
    scope_version integer NOT NULL DEFAULT 1 CHECK (scope_version = 1),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'cancelled')),
    requested_by text NOT NULL CHECK (length(requested_by) BETWEEN 1 AND 120),
    key_digest text NOT NULL CHECK (key_digest ~ '^[a-f0-9]{64}$'),
    intent_digest text NOT NULL CHECK (intent_digest ~ '^[a-f0-9]{64}$'),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    cancelled_by text CHECK (length(cancelled_by) BETWEEN 1 AND 120),
    cancelled_at timestamptz,
    CONSTRAINT deletion_request_cancel_state CHECK (
        (state = 'pending' AND cancelled_by IS NULL AND cancelled_at IS NULL)
        OR (state = 'cancelled' AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)
    ),
    UNIQUE (organization_id, requested_by, key_digest),
    UNIQUE (organization_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS deletion_request_one_pending
    ON organization.deletion_request(organization_id) WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS deletion_request_page
    ON organization.deletion_request(organization_id, requested_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS deletion_request_pending_discovery
    ON organization.deletion_request(requested_at, id) WHERE state = 'pending';

CREATE TABLE IF NOT EXISTS organization.deletion_request_event (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id varchar(120) NOT NULL,
    request_id uuid NOT NULL,
    actor_id text NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 120),
    action text NOT NULL CHECK (action IN ('requested', 'cancelled')),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (organization_id, request_id)
        REFERENCES organization.deletion_request(organization_id, id) ON DELETE CASCADE,
    UNIQUE (request_id, action)
);

CREATE OR REPLACE FUNCTION organization.fn_deletion_request_json(p_request organization.deletion_request)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'id', p_request.id,
        'organizationId', p_request.organization_id,
        'kind', p_request.kind,
        'scopeVersion', p_request.scope_version,
        'state', p_request.state,
        'requestedBy', p_request.requested_by,
        'requestedAt', p_request.requested_at,
        'cancelledBy', p_request.cancelled_by,
        'cancelledAt', p_request.cancelled_at
    );
$$;

CREATE OR REPLACE VIEW organization.pending_deletion_requests AS
SELECT request.id,
       request.organization_id AS "organizationId",
       profile.name AS "organizationName",
       request.kind,
       request.scope_version AS "scopeVersion",
       request.state,
       request.requested_by AS "requestedBy",
       request.requested_at AS "requestedAt"
FROM organization.deletion_request request
JOIN organization.profile profile ON profile.id = request.organization_id
WHERE request.state = 'pending';

CREATE OR REPLACE FUNCTION organization.fn_deletion_request_cancel(
    p_organization_id text, p_actor_id text, p_request_id uuid
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE
    existing organization.deletion_request;
BEGIN
    IF EXISTS (SELECT 1 FROM organization.deletion_operation WHERE organization_id=p_organization_id AND id=p_request_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','irreversible_operation'); RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization.deletion_owner WHERE organization_id=p_organization_id AND subject_id=p_actor_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
    END IF;
    IF p_actor_id IS NULL OR length(p_actor_id) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invalid deletion actor';
    END IF;
    PERFORM 1 FROM organization.profile WHERE id = p_organization_id FOR UPDATE;
    SELECT * INTO existing FROM organization.deletion_request
    WHERE organization_id = p_organization_id AND id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN QUERY SELECT jsonb_build_object('error', 'not_found');
        RETURN;
    END IF;
    IF existing.state = 'pending' THEN
        UPDATE organization.deletion_request SET state = 'cancelled', cancelled_by = p_actor_id, cancelled_at = clock_timestamp()
        WHERE organization_id = p_organization_id AND id = p_request_id AND state = 'pending'
        RETURNING * INTO existing;
        INSERT INTO organization.deletion_request_event(organization_id, request_id, actor_id, action)
        VALUES (p_organization_id, existing.id, p_actor_id, 'cancelled');
    END IF;
    RETURN QUERY SELECT jsonb_build_object('request', organization.fn_deletion_request_json(existing));
END;
$$;

CREATE TABLE IF NOT EXISTS organization.deletion_lifecycle (
    organization_id text PRIMARY KEY,
    state text NOT NULL CHECK (state IN ('deleting', 'sql_core_deleted','active_data_deleted')),
    generation uuid NOT NULL DEFAULT gen_random_uuid(),
    fenced_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS organization.deletion_owner (
    organization_id text PRIMARY KEY REFERENCES organization.profile(id) ON DELETE CASCADE,
    subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 120),
    verified_issuer text NOT NULL CHECK (length(verified_issuer) BETWEEN 1 AND 2048),
    assigned_by text NOT NULL CHECK (length(assigned_by) BETWEEN 1 AND 120),
    assigned_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION organization.fn_deletion_owner_set(
    p_organization_id text,p_actor_id text,p_subject_id text,p_verified_issuer text,p_initial boolean
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE owner organization.deletion_owner; BEGIN
    IF p_subject_id IS NULL OR length(p_subject_id) NOT BETWEEN 1 AND 120
        OR p_verified_issuer IS NULL OR length(p_verified_issuer) NOT BETWEEN 1 AND 2048 THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid deletion owner';
    END IF;
    PERFORM organization.fn_tenant_admins_lock(p_organization_id::varchar);
    PERFORM pg_advisory_xact_lock(hashtextextended('organization-deletion:' || p_organization_id,0));
    IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_organization_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','irreversible_operation'); RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization.assignments WHERE tenant_id=p_organization_id AND subject_type='user' AND subject_id=p_subject_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
    END IF;
    SELECT * INTO owner FROM organization.deletion_owner WHERE organization_id=p_organization_id FOR UPDATE;
    IF p_initial THEN
        IF FOUND THEN RETURN QUERY SELECT jsonb_build_object('error','owner_already_assigned'); RETURN; END IF;
        INSERT INTO organization.deletion_owner(organization_id,subject_id,verified_issuer,assigned_by)
        VALUES(p_organization_id,p_subject_id,p_verified_issuer,p_actor_id);
    ELSE
        IF NOT FOUND OR owner.subject_id<>p_actor_id OR owner.verified_issuer<>p_verified_issuer
            OR NOT EXISTS (SELECT 1 FROM organization.assignments WHERE tenant_id=p_organization_id AND subject_type='user' AND subject_id=p_actor_id) THEN
            RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
        END IF;
        UPDATE organization.deletion_owner SET subject_id=p_subject_id,assigned_by=p_actor_id,assigned_at=clock_timestamp()
        WHERE organization_id=p_organization_id;
    END IF;
    RETURN QUERY SELECT jsonb_build_object('ownerUserId',p_subject_id);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_owner_get(p_organization_id text)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('ownerUserId',(SELECT subject_id FROM organization.deletion_owner WHERE organization_id=p_organization_id),
        'fenced',EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_organization_id));
$$;

CREATE TABLE IF NOT EXISTS organization.deletion_operation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id text NOT NULL UNIQUE,
    generation uuid NOT NULL DEFAULT gen_random_uuid(),
    requested_by text NOT NULL,
    verified_issuer text NOT NULL,
    key_digest text NOT NULL CHECK (key_digest ~ '^[a-f0-9]{64}$'),
    intent_digest text NOT NULL CHECK (intent_digest ~ '^[a-f0-9]{64}$'),
    recovery_digest text NOT NULL CHECK (recovery_digest ~ '^[a-f0-9]{64}$'),
    state text NOT NULL DEFAULT 'deleting' CHECK (state IN ('deleting','awaiting_handlers','active_data_deleted')),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    lease_token uuid,
    lease_until timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    failure_code text,
    journal_record text,
    journal_sha256 text,
    journal_object_generation text,
    journal_acknowledged_at timestamptz,
    UNIQUE (organization_id, requested_by, key_digest)
);
CREATE INDEX IF NOT EXISTS deletion_operation_receipt_recovery
    ON organization.deletion_operation(verified_issuer,requested_by,recovery_digest,requested_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS organization.deletion_step (
    operation_id uuid NOT NULL REFERENCES organization.deletion_operation(id),
    name text NOT NULL CHECK (name IN ('sql_core','archives','provider','redis','delayed_writers','restore')),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','succeeded')),
    acknowledged_at timestamptz,
    PRIMARY KEY (operation_id,name)
);

CREATE TABLE IF NOT EXISTS organization.deletion_resource (
    operation_id uuid NOT NULL REFERENCES organization.deletion_operation(id),
    device_id integer NOT NULL,
    external_id text NOT NULL,
    sql_deleted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (operation_id,device_id)
);

CREATE TABLE IF NOT EXISTS organization.deletion_sql_scope (
    relation_name text PRIMARY KEY,
    tenant_column name NOT NULL,
    ownership_kind text NOT NULL DEFAULT 'tenant' CHECK (ownership_kind IN ('tenant','device','json_tenant')),
    delete_order integer NOT NULL DEFAULT 0,
    owner_column_type text
);
INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column) VALUES
    ('organization.profile','id'),
    ('organization.assignments','tenant_id'),
    ('organization.personas','tenant_id'),
    ('organization.user_groups','tenant_id'),
    ('organization.authz_audit','tenant_id'),
    ('organization.deletion_owner','organization_id'),
    ('device.list','organization_id')
ON CONFLICT DO NOTHING;

INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column) VALUES
    ('device.blu_device','organization_id'),
    ('device.blu_key_event','organization_id'),
    ('device.blu_transport','organization_id'),
    ('device.device_serves','organization_id'),
    ('device.event_log','organization_id'),
    ('device.hardware_replacement_audit','organization_id'),
    ('device.list','organization_id'),
    ('device.retired_external_identity','organization_id'),
    ('device.virtual_device','organization_id'),
    ('device.virtual_device_binding','organization_id'),
    ('device.virtual_device_profile','organization_id'),
    ('device.virtual_device_projected_sample','organization_id'),
    ('device.virtual_device_sample_source','organization_id'),
    ('device.virtual_metadata','organization_id'),
    ('device.visual_asset','organization_id'),
    ('device_em.commodity_repair','organization_id'),
    ('device_em.commodity_repair_archive_20049','organization_id'),
    ('device_em.live_debug_capture','organization_id'),
    ('fm.baseline_change_point','organization_id'),
    ('fm.baseline_exclusion','organization_id'),
    ('fm.baseline_residual_day','organization_id'),
    ('fm.event_journal','organization_id'),
    ('fm.event_journal_device_debug','organization_id'),
    ('fm.event_journal_watermark','organization_id'),
    ('fm.hour_of_week_baseline','organization_id'),
    ('fm.hour_of_week_baseline_temp','organization_id'),
    ('fm.ir_library','organization_id'),
    ('fm.logical_meter','organization_id'),
    ('fm.logical_meter_meaning_history','organization_id'),
    ('fm.logical_meter_meaning_review','organization_id'),
    ('fm.mcp_operation','organization_id'),
    ('fm.meter_connection','organization_id'),
    ('fm.scoped_automation','tenant_id'),
    ('logging.audit_log','organization_id'),
    ('logging.report_configs','organization_id'),
    ('notifications.alert_annotations','organization_id'),
    ('notifications.alert_instances','organization_id'),
    ('notifications.alert_rule_device_scope','organization_id'),
    ('notifications.alert_rule_entity_scope','organization_id'),
    ('notifications.alert_rule_template_device_scope','organization_id'),
    ('notifications.alert_rule_template_entity_scope','organization_id'),
    ('notifications.alert_rule_templates','organization_id'),
    ('notifications.alert_rules','organization_id'),
    ('notifications.channels','organization_id'),
    ('notifications.cost_budget_period_fires','organization_id'),
    ('notifications.delivery_group','organization_id'),
    ('notifications.delivery_jobs','organization_id'),
    ('notifications.delivery_recipient_audit','organization_id'),
    ('notifications.destination_groups','organization_id'),
    ('notifications.email_assets','organization_id'),
    ('notifications.email_templates','organization_id'),
    ('notifications.inbox_items','organization_id'),
    ('notifications.maintenance_windows','organization_id'),
    ('notifications.message_template','organization_id'),
    ('notifications.notification_digest_items','organization_id'),
    ('notifications.notification_suppressions','organization_id'),
    ('notifications.oauth_states','organization_id'),
    ('notifications.on_call_schedules','organization_id'),
    ('notifications.provider_receipts','organization_id'),
    ('notifications.push_tokens','organization_id'),
    ('notifications.routing_policies','organization_id'),
    ('notifications.system_email_config','organization_id'),
    ('notifications.user_notification_preferences','organization_id'),
    ('organization.assignment_device_scope','tenant_id'),
    ('organization.assignments','tenant_id'),
    ('organization.authz_audit','tenant_id'),
    ('organization.backup_jobs','tenant_id'),
    ('organization.backup_units','tenant_id'),
    ('organization.bill_actuals','organization_id'),
    ('organization.carbon_accounting_archive_7359','organization_id'),
    ('organization.carbon_price','organization_id'),
    ('organization.certificate_jobs','tenant_id'),
    ('organization.certificate_pushes','tenant_id'),
    ('organization.certificates','tenant_id'),
    ('organization.credential_jobs','tenant_id'),
    ('organization.credential_pushes','tenant_id'),
    ('organization.credential_reveal_audit','tenant_id'),
    ('organization.device_credentials','tenant_id'),
    ('organization.device_ingress_connection','organization_id'),
    ('organization.device_ingress_credential','organization_id'),
    ('organization.device_ingress_enrollment_token','organization_id'),
    ('organization.device_ingress_identity','organization_id'),
    ('organization.device_ingress_pending_disconnect','organization_id'),
    ('organization.device_ingress_rejection','organization_id'),
    ('organization.device_ingress_rotation_job','organization_id'),
    ('organization.device_ingress_setup_session','organization_id'),
    ('organization.device_ingress_waiting_room','organization_id'),
    ('organization.emission_factor','organization_id'),
    ('organization.energy_source','organization_id'),
    ('organization.firmware_jobs','tenant_id'),
    ('organization.firmware_units','tenant_id'),
    ('organization.fm_scoped_pats','tenant_id'),
    ('organization.gas_calorific_value','organization_id'),
    ('organization.gas_conversion_archive_7362','organization_id'),
    ('organization.gas_conversion_profile','organization_id'),
    ('organization.gas_pricing_zone','organization_id'),
    ('organization.group_members','organization_id'),
    ('organization.group_serves','organization_id'),
    ('organization.groups','organization_id'),
    ('organization.italia_pool_chemistry_policy','organization_id'),
    ('organization.italia_pool_register_entry','organization_id'),
    ('organization.kind','organization_id'),
    ('organization.location_assignments','organization_id'),
    ('organization.locations','organization_id'),
    ('organization.pending_admission','organization_id'),
    ('organization.personas','tenant_id'),
    ('organization.report_templates','organization_id'),
    ('organization.scoped_token','organization_id'),
    ('organization.service_user_token_meta','organization_id'),
    ('organization.tag_assignments','organization_id'),
    ('organization.tags','organization_id'),
    ('organization.tariff','organization_id'),
    ('organization.tariff_assignment','organization_id'),
    ('organization.tariff_charge_class','organization_id'),
    ('organization.tariff_commodity_rollback_archive_7363','organization_id'),
    ('organization.tariff_export_assignment','organization_id'),
    ('organization.tariff_export_assignment_archive_7360','organization_id'),
    ('organization.tariff_price_component','organization_id'),
    ('organization.tariff_price_component_archive_7361','organization_id'),
    ('organization.tenant_admin_removal','tenant_id'),
    ('organization.user_groups','tenant_id'),
    ('ui.dashboard','organization_id'),
    ('ui.dashboard_activity_log','organization_id'),
    ('ui.dashboard_device_ref','organization_id'),
    ('ui.dashboard_item_action','organization_id'),
    ('ui.dashboard_template','organization_id'),
    ('ui.report_template_device_ref','organization_id'),
    ('ui.report_template_device_selector','organization_id')
ON CONFLICT DO NOTHING;

INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column,ownership_kind) VALUES
    ('device_em.em_completeness_state','device','device'),
    ('device_em.em_counter_reading','device','device'),
    ('device_em.em_device_gap','device','device'),
    ('device_em.em_incomplete_range','device','device'),
    ('device_em.em_record_hold','device','device'),
    ('device_em.energy_15min','device','device'),
    ('device_em.energy_1d','device','device'),
    ('device_em.energy_1h','device','device'),
    ('device_em.energy_1mo','device','device'),
    ('device_em.energy_cost_day','device','device'),
    ('device_em.energy_cost_log','device','device'),
    ('device_em.energy_total_log','device','device'),
    ('device_em.lifetime_counters','device','device'),
    ('device_em.live_debug_frame','device','device'),
    ('device_em.power_peak_1h','device','device'),
    ('device_em.rollup_abandoned','device','device'),
    ('device_em.rollup_dirty','device','device'),
    ('device_em.rollup_held_evidence','device','device'),
    ('device_em.stats','device','device'),
    ('device_em.sync','device','device'),
    ('device_em.sync_rejected','device','device'),
    ('device_sensor.events','device','device'),
    ('device_sensor.numeric_15min','device','device'),
    ('device.status','id','device'),
    ('fm.energy_classification','device','device'),
    ('fm.energy_classification_audit','device','device')
ON CONFLICT DO NOTHING;

UPDATE organization.deletion_sql_scope scope SET delete_order=ordering.rank
FROM (VALUES
    ('device.blu_device'::text,4),
    ('device.blu_key_event'::text,6),
    ('device.blu_transport'::text,5),
    ('device.device_serves'::text,4),
    ('device.event_log'::text,4),
    ('device.hardware_replacement_audit'::text,2),
    ('device.list'::text,3),
    ('device.retired_external_identity'::text,1),
    ('device.status'::text,1),
    ('device.virtual_device'::text,4),
    ('device.virtual_device_binding'::text,5),
    ('device.virtual_device_profile'::text,2),
    ('device.virtual_device_projected_sample'::text,6),
    ('device.virtual_device_sample_source'::text,6),
    ('device.virtual_metadata'::text,4),
    ('device.visual_asset'::text,2),
    ('device_em.commodity_repair'::text,4),
    ('device_em.commodity_repair_archive_20049'::text,1),
    ('device_em.em_completeness_state'::text,1),
    ('device_em.em_counter_reading'::text,1),
    ('device_em.em_device_gap'::text,1),
    ('device_em.em_incomplete_range'::text,1),
    ('device_em.em_record_hold'::text,1),
    ('device_em.energy_15min'::text,1),
    ('device_em.energy_1d'::text,1),
    ('device_em.energy_1h'::text,1),
    ('device_em.energy_1mo'::text,1),
    ('device_em.energy_cost_day'::text,1),
    ('device_em.energy_cost_log'::text,1),
    ('device_em.energy_total_log'::text,1),
    ('device_em.lifetime_counters'::text,1),
    ('device_em.live_debug_capture'::text,1),
    ('device_em.live_debug_frame'::text,2),
    ('device_em.power_peak_1h'::text,1),
    ('device_em.rollup_abandoned'::text,1),
    ('device_em.rollup_dirty'::text,1),
    ('device_em.rollup_held_evidence'::text,2),
    ('device_em.stats'::text,1),
    ('device_em.sync'::text,1),
    ('device_em.sync_rejected'::text,1),
    ('device_sensor.events'::text,1),
    ('device_sensor.numeric_15min'::text,1),
    ('fm.baseline_change_point'::text,2),
    ('fm.baseline_exclusion'::text,2),
    ('fm.baseline_residual_day'::text,2),
    ('fm.energy_classification'::text,1),
    ('fm.energy_classification_audit'::text,1),
    ('fm.event_journal'::text,1),
    ('fm.event_journal_device_debug'::text,1),
    ('fm.event_journal_watermark'::text,1),
    ('fm.hour_of_week_baseline'::text,2),
    ('fm.hour_of_week_baseline_temp'::text,2),
    ('fm.ir_library'::text,1),
    ('fm.logical_meter'::text,3),
    ('fm.logical_meter_meaning_history'::text,4),
    ('fm.logical_meter_meaning_review'::text,4),
    ('fm.mcp_operation'::text,1),
    ('fm.meter_connection'::text,4),
    ('fm.scoped_automation'::text,1),
    ('logging.audit_log'::text,4),
    ('logging.report_configs'::text,1),
    ('notifications.alert_annotations'::text,5),
    ('notifications.alert_instances'::text,4),
    ('notifications.alert_rule_device_scope'::text,4),
    ('notifications.alert_rule_entity_scope'::text,4),
    ('notifications.alert_rule_template_device_scope'::text,4),
    ('notifications.alert_rule_template_entity_scope'::text,4),
    ('notifications.alert_rule_templates'::text,2),
    ('notifications.alert_rules'::text,3),
    ('notifications.channels'::text,2),
    ('notifications.cost_budget_period_fires'::text,4),
    ('notifications.delivery_group'::text,4),
    ('notifications.delivery_jobs'::text,6),
    ('notifications.delivery_recipient_audit'::text,1),
    ('notifications.destination_groups'::text,2),
    ('notifications.email_assets'::text,2),
    ('notifications.email_templates'::text,2),
    ('notifications.inbox_items'::text,5),
    ('notifications.maintenance_windows'::text,2),
    ('notifications.message_template'::text,2),
    ('notifications.notification_digest_items'::text,5),
    ('notifications.notification_suppressions'::text,2),
    ('notifications.oauth_states'::text,3),
    ('notifications.on_call_schedules'::text,2),
    ('notifications.provider_receipts'::text,3),
    ('notifications.push_tokens'::text,2),
    ('notifications.routing_policies'::text,2),
    ('notifications.system_email_config'::text,2),
    ('notifications.user_notification_preferences'::text,2),
    ('organization.assignment_device_scope'::text,4),
    ('organization.assignments'::text,3),
    ('organization.authz_audit'::text,2),
    ('organization.backup_jobs'::text,1),
    ('organization.backup_units'::text,4),
    ('organization.bill_actuals'::text,2),
    ('organization.carbon_accounting_archive_7359'::text,1),
    ('organization.carbon_price'::text,2),
    ('organization.certificate_jobs'::text,3),
    ('organization.certificate_pushes'::text,4),
    ('organization.certificates'::text,2),
    ('organization.credential_jobs'::text,2),
    ('organization.credential_pushes'::text,4),
    ('organization.credential_reveal_audit'::text,4),
    ('organization.device_credentials'::text,4),
    ('organization.device_ingress_connection'::text,4),
    ('organization.device_ingress_credential'::text,3),
    ('organization.device_ingress_enrollment_token'::text,2),
    ('organization.device_ingress_identity'::text,2),
    ('organization.device_ingress_pending_disconnect'::text,1),
    ('organization.device_ingress_rejection'::text,4),
    ('organization.device_ingress_rotation_job'::text,4),
    ('organization.device_ingress_setup_session'::text,2),
    ('organization.device_ingress_waiting_room'::text,3),
    ('organization.emission_factor'::text,2),
    ('organization.energy_source'::text,2),
    ('organization.firmware_jobs'::text,1),
    ('organization.firmware_units'::text,4),
    ('organization.fm_scoped_pats'::text,2),
    ('organization.gas_calorific_value'::text,3),
    ('organization.gas_conversion_archive_7362'::text,1),
    ('organization.gas_conversion_profile'::text,4),
    ('organization.gas_pricing_zone'::text,2),
    ('organization.group_members'::text,4),
    ('organization.group_serves'::text,1),
    ('organization.groups'::text,3),
    ('organization.italia_pool_chemistry_policy'::text,1),
    ('organization.italia_pool_register_entry'::text,1),
    ('organization.kind'::text,2),
    ('organization.location_assignments'::text,4),
    ('organization.locations'::text,2),
    ('organization.pending_admission'::text,2),
    ('organization.personas'::text,2),
    ('organization.report_templates'::text,2),
    ('organization.scoped_token'::text,2),
    ('organization.service_user_token_meta'::text,2),
    ('organization.tag_assignments'::text,4),
    ('organization.tags'::text,2),
    ('organization.tariff'::text,2),
    ('organization.tariff_assignment'::text,4),
    ('organization.tariff_charge_class'::text,1),
    ('organization.tariff_commodity_rollback_archive_7363'::text,1),
    ('organization.tariff_export_assignment'::text,4),
    ('organization.tariff_export_assignment_archive_7360'::text,1),
    ('organization.tariff_price_component'::text,3),
    ('organization.tariff_price_component_archive_7361'::text,1),
    ('organization.tenant_admin_removal'::text,2),
    ('organization.user_groups'::text,2),
    ('ui.dashboard'::text,4),
    ('ui.dashboard_activity_log'::text,5),
    ('ui.dashboard_device_ref'::text,5),
    ('ui.dashboard_item_action'::text,2),
    ('ui.dashboard_template'::text,1),
    ('ui.report_template_device_ref'::text,4),
    ('ui.report_template_device_selector'::text,3)
) ordering(relation_name,rank) WHERE scope.relation_name=ordering.relation_name;

CREATE TABLE IF NOT EXISTS organization.deletion_parent_scope (
    relation_name text PRIMARY KEY,
    reference_column name NOT NULL,
    owner_query text NOT NULL,
    capture_query text NOT NULL,
    reference_type text NOT NULL,
    delete_order integer NOT NULL,
    suppress_cleanup_insert boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS organization.deletion_parent_resource (
    operation_id uuid NOT NULL REFERENCES organization.deletion_operation(id),
    relation_name text NOT NULL REFERENCES organization.deletion_parent_scope(relation_name),
    key_value text NOT NULL,
    PRIMARY KEY(operation_id,relation_name,key_value)
);
INSERT INTO organization.deletion_parent_scope(relation_name,reference_column,owner_query,capture_query,reference_type,delete_order) VALUES
    ('device.blu_transport_component','transport_id','SELECT organization_id::text FROM device.blu_transport WHERE id=$1::uuid','SELECT id::text FROM device.blu_transport WHERE organization_id=$1','uuid',2),
    ('fm.logical_meter_point','logical_meter_id','SELECT organization_id::text FROM fm.logical_meter WHERE id=$1::bigint','SELECT id::text FROM fm.logical_meter WHERE organization_id=$1','bigint',2),
    ('fm.scoped_automation_invocation','automation_id','SELECT tenant_id::text FROM fm.scoped_automation WHERE id=$1::uuid','SELECT id::text FROM fm.scoped_automation WHERE tenant_id=$1','uuid',2),
    ('logging.report_instances','report_config_id','SELECT organization_id::text FROM logging.report_configs WHERE id=$1::integer','SELECT id::text FROM logging.report_configs WHERE organization_id=$1','integer',2),
    ('notifications.alert_rule_destination_channels','rule_id','SELECT organization_id::text FROM notifications.alert_rules WHERE id=$1::integer','SELECT id::text FROM notifications.alert_rules WHERE organization_id=$1','integer',2),
    ('notifications.alert_rule_destination_groups','rule_id','SELECT organization_id::text FROM notifications.alert_rules WHERE id=$1::integer','SELECT id::text FROM notifications.alert_rules WHERE organization_id=$1','integer',2),
    ('notifications.alert_rule_template_scope_state','template_id','SELECT organization_id::text FROM notifications.alert_rule_templates WHERE id=$1::integer','SELECT id::text FROM notifications.alert_rule_templates WHERE organization_id=$1','integer',2),
    ('notifications.alert_transitions','alert_id','SELECT organization_id::text FROM notifications.alert_instances WHERE id=$1::integer','SELECT id::text FROM notifications.alert_instances WHERE organization_id=$1','integer',2),
    ('notifications.channel_secrets','endpoint_id','SELECT organization_id::text FROM notifications.channels WHERE id=$1::integer','SELECT id::text FROM notifications.channels WHERE organization_id=$1','integer',2),
    ('notifications.delivery_attempts','job_id','SELECT organization_id::text FROM notifications.delivery_jobs WHERE id=$1::integer','SELECT id::text FROM notifications.delivery_jobs WHERE organization_id=$1','integer',2),
    ('notifications.delivery_group_member','group_id','SELECT organization_id::text FROM notifications.delivery_group WHERE id=$1::bigint','SELECT id::text FROM notifications.delivery_group WHERE organization_id=$1','bigint',2),
    ('notifications.destination_group_members','destination_group_id','SELECT organization_id::text FROM notifications.destination_groups WHERE id=$1::integer','SELECT id::text FROM notifications.destination_groups WHERE organization_id=$1','integer',2),
    ('organization.certificate_device_groups','certificate_id','SELECT tenant_id::text FROM organization.certificates WHERE id=$1::uuid','SELECT id::text FROM organization.certificates WHERE tenant_id=$1','uuid',2),
    ('organization.tariff_live_price','tariff_id','SELECT organization_id::text FROM organization.tariff WHERE id=$1::integer','SELECT id::text FROM organization.tariff WHERE organization_id=$1','integer',2),
    ('organization.tariff_live_source','tariff_id','SELECT organization_id::text FROM organization.tariff WHERE id=$1::integer','SELECT id::text FROM organization.tariff WHERE organization_id=$1','integer',2),
    ('organization.tariff_season','tariff_id','SELECT organization_id::text FROM organization.tariff WHERE id=$1::integer','SELECT id::text FROM organization.tariff WHERE organization_id=$1','integer',2),
    ('ui.dashboard_device_ref_state','dashboard_id','SELECT organization_id::text FROM ui.dashboard WHERE id=$1::integer','SELECT id::text FROM ui.dashboard WHERE organization_id=$1','integer',2),
    ('ui.dashboard_item','dashboard','SELECT organization_id::text FROM ui.dashboard WHERE id=$1::integer','SELECT id::text FROM ui.dashboard WHERE organization_id=$1','integer',2),
    ('ui.dashboard_order_user','dashboard_id','SELECT organization_id::text FROM ui.dashboard WHERE id=$1::bigint','SELECT id::text FROM ui.dashboard WHERE organization_id=$1','bigint',2),
    ('ui.dashboard_pin','dashboard_id','SELECT organization_id::text FROM ui.dashboard WHERE id=$1::bigint','SELECT id::text FROM ui.dashboard WHERE organization_id=$1','bigint',2),
    ('ui.dashboard_settings','dashboard_id','SELECT organization_id::text FROM ui.dashboard WHERE id=$1::integer','SELECT id::text FROM ui.dashboard WHERE organization_id=$1','integer',2),
    ('organization.tariff_window','season_id','SELECT tariff.organization_id::text FROM organization.tariff_season season JOIN organization.tariff tariff ON tariff.id=season.tariff_id WHERE season.id=$1::int','SELECT season.id::text FROM organization.tariff_season season JOIN organization.tariff tariff ON tariff.id=season.tariff_id WHERE tariff.organization_id=$1','integer',3)
ON CONFLICT DO NOTHING;

INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column,ownership_kind,delete_order) VALUES
    ('fm.logical_meter_meaning_archive_6949','payload','json_tenant',2),
    ('device.blu_sample_provenance','blu_device_list_id','device',6),
    ('device.virtual_device_binding_event','virtual_device_list_id','device',6)
ON CONFLICT DO NOTHING;
INSERT INTO organization.deletion_parent_scope(relation_name,reference_column,owner_query,capture_query,reference_type,delete_order,suppress_cleanup_insert) VALUES
    ('device_em.energy_cost_price_log','tariff_id','SELECT organization_id::text FROM organization.tariff WHERE id=$1::integer','SELECT id::text FROM organization.tariff WHERE organization_id=$1','integer',3,true)
ON CONFLICT DO NOTHING;

UPDATE organization.deletion_sql_scope scope SET owner_column_type=format_type(attribute.atttypid,attribute.atttypmod)
FROM pg_attribute attribute WHERE attribute.attrelid=to_regclass(scope.relation_name)
AND attribute.attname=scope.tenant_column AND attribute.attnum>0 AND NOT attribute.attisdropped
AND scope.owner_column_type IS NULL;

CREATE TABLE IF NOT EXISTS organization.deletion_execution (
    transaction_id bigint PRIMARY KEY,
    operation_id uuid NOT NULL REFERENCES organization.deletion_operation(id),
    lease_token uuid NOT NULL
);

CREATE OR REPLACE FUNCTION organization.fn_deletion_prepare_jobs(p_organization_id text)
RETURNS void LANGUAGE plpgsql AS $$ DECLARE scope record; job record; BEGIN
    FOR scope IN SELECT * FROM (VALUES
        ('backup','backup_jobs','backup_units'),('firmware','firmware_jobs','firmware_units'),
        ('certificate','certificate_jobs','certificate_pushes'),('credential','credential_jobs','credential_pushes')
    ) mapping(kind,jobs,units) LOOP
        FOR job IN EXECUTE format('SELECT id FROM organization.%I WHERE tenant_id=$1 ORDER BY id',scope.jobs) USING p_organization_id LOOP
            IF scope.kind IN ('backup','firmware') THEN
                PERFORM fm.fn_job_cancel(scope.kind::varchar,p_organization_id::varchar,job.id);
            ELSE
                PERFORM fm.fn_extended_job_cancel(scope.kind::varchar,p_organization_id::varchar,job.id);
            END IF;
        END LOOP;
        EXECUTE format('INSERT INTO organization.deletion_activity(organization_id,kind,instance_id)
            SELECT $1,''dispatch'',''deletion-job:%s:''||unit.id||'':''||COALESCE(unit.execution_id::text,''missing'')
            FROM organization.%I unit WHERE unit.tenant_id=$1 AND unit.dispatch_state=''dispatched''
            AND (unit.outcome_state=''unknown'' OR (unit.outcome_state=''active'' AND unit.status NOT IN (''done'',''failed'',''applied'',''ok'',''rolled_back'')))
            AND NOT EXISTS(SELECT 1 FROM organization.deletion_activity activity WHERE activity.organization_id=$1
                AND activity.instance_id=''deletion-job:%s:''||unit.id||'':''||COALESCE(unit.execution_id::text,''missing''))',scope.units,scope.units,scope.units)
        USING p_organization_id;
    END LOOP;
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_job_settlement(p_relation text,p_old jsonb,p_new jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE allowed text[]; terminal text[]; BEGIN
    CASE p_relation
        WHEN 'backup_units' THEN allowed:=ARRAY['status','phase','backup_id','result','last_error','finished_at']; terminal:=ARRAY['done','failed'];
        WHEN 'firmware_units' THEN allowed:=ARRAY['status','phase','progress_percent','final_version','final_fw_id','result','last_error','finished_at']; terminal:=ARRAY['done','failed'];
        WHEN 'certificate_pushes' THEN allowed:=ARRAY['status','last_error','applied_at','requires_reboot']; terminal:=ARRAY['applied','failed','rolled_back'];
        WHEN 'credential_pushes' THEN allowed:=ARRAY['status','last_error','applied_at']; terminal:=ARRAY['ok','failed'];
        ELSE RETURN NULL;
    END CASE;
    IF p_old->>'dispatch_state'<>'dispatched' OR p_old->>'outcome_state'<>'active'
        OR p_old->>'status'<>'in_progress' OR p_old->>'execution_id' IS NULL
        OR (p_old-allowed) IS DISTINCT FROM (p_new-allowed)
        OR NOT EXISTS(SELECT 1 FROM organization.deletion_activity WHERE organization_id=p_old->>'tenant_id'
            AND kind='dispatch' AND instance_id='deletion-job:'||p_relation||':'||(p_old->>'id')||':'||(p_old->>'execution_id')) THEN RETURN NULL; END IF;
    IF p_new->>'status'='in_progress' THEN RETURN jsonb_build_object('skip',true); END IF;
    IF NOT (p_new->>'status'=ANY(terminal)) THEN RETURN NULL; END IF;
    RETURN p_old||jsonb_build_object('status',p_new->>'status','phase',p_new->>'status',
        'backup_id',NULL,'result',NULL,'last_error',NULL,'final_version',NULL,'final_fw_id',NULL,
        'progress_percent',NULL,'requires_reboot',false,'finished_at',clock_timestamp(),
        'applied_at',CASE WHEN p_new->>'status' IN ('applied','ok') THEN clock_timestamp() ELSE NULL END);
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_job_events_allowed(p_organization_id text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_organization_id);
$$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_job_settled() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.status IN ('done','failed','applied','ok','rolled_back') AND EXISTS(
        SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=NEW.tenant_id) THEN
        DELETE FROM organization.deletion_activity WHERE organization_id=NEW.tenant_id AND kind='dispatch'
            AND instance_id='deletion-job:'||TG_TABLE_NAME||':'||NEW.id||':'||NEW.execution_id;
    END IF;
    RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    tenant text;
    previous_tenant text;
    cleanup boolean;
    settlement jsonb;
    parent_scope organization.deletion_parent_scope;
BEGIN
    IF TG_ARGV[1] IN ('parent','derived_parent') THEN
        SELECT * INTO STRICT parent_scope FROM organization.deletion_parent_scope WHERE relation_name=TG_ARGV[2]::text;
        EXECUTE parent_scope.owner_query INTO tenant USING to_jsonb(NEW)->>parent_scope.reference_column::text;
        EXECUTE parent_scope.owner_query INTO previous_tenant USING to_jsonb(OLD)->>parent_scope.reference_column::text;
        IF tenant IS NULL THEN
            SELECT operation.organization_id INTO tenant FROM organization.deletion_parent_resource resource
            JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
            WHERE resource.relation_name=parent_scope.relation_name AND resource.key_value=to_jsonb(NEW)->>parent_scope.reference_column::text;
        END IF;
        IF previous_tenant IS NULL THEN
            SELECT operation.organization_id INTO previous_tenant FROM organization.deletion_parent_resource resource
            JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
            WHERE resource.relation_name=parent_scope.relation_name AND resource.key_value=to_jsonb(OLD)->>parent_scope.reference_column::text;
        END IF;
    ELSIF TG_ARGV[1] = 'json_tenant' THEN
        tenant:=to_jsonb(NEW)->TG_ARGV[0]->>'organization_id';
        previous_tenant:=to_jsonb(OLD)->TG_ARGV[0]->>'organization_id';
    ELSIF TG_ARGV[1] = 'device' THEN
        SELECT organization_id INTO tenant FROM device.list
        WHERE id=(to_jsonb(NEW)->>TG_ARGV[0])::integer;
        IF tenant IS NULL THEN
            SELECT operation.organization_id INTO tenant FROM organization.deletion_resource resource
            JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
            WHERE resource.device_id=(to_jsonb(NEW)->>TG_ARGV[0])::integer;
        END IF;
        SELECT organization_id INTO previous_tenant FROM device.list
        WHERE id=(to_jsonb(OLD)->>TG_ARGV[0])::integer;
        IF previous_tenant IS NULL THEN
            SELECT operation.organization_id INTO previous_tenant FROM organization.deletion_resource resource
            JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
            WHERE resource.device_id=(to_jsonb(OLD)->>TG_ARGV[0])::integer;
        END IF;
    ELSIF TG_TABLE_NAME = 'user_group_memberships' THEN
        SELECT tenant_id INTO tenant FROM organization.user_groups
        WHERE id = COALESCE(NEW.group_id,OLD.group_id);
        SELECT tenant_id INTO previous_tenant FROM organization.user_groups
        WHERE id = OLD.group_id;
    ELSE
        tenant := COALESCE(to_jsonb(NEW)->>TG_ARGV[0],to_jsonb(OLD)->>TG_ARGV[0]);
        previous_tenant := to_jsonb(OLD)->>TG_ARGV[0];
    END IF;
    FOR tenant IN SELECT DISTINCT value FROM unnest(ARRAY[tenant,previous_tenant]) value WHERE value IS NOT NULL ORDER BY value LOOP
        IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('organization-deletion:' || tenant,0)) THEN
            RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='organization lifecycle contention';
        END IF;
        IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
            IF TG_OP='UPDATE' AND TG_TABLE_SCHEMA='organization' THEN
                settlement:=organization.fn_deletion_job_settlement(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW));
                IF settlement IS NOT NULL THEN
                    IF settlement->>'skip'='true' THEN RETURN NULL; END IF;
                    NEW:=jsonb_populate_record(NEW,settlement);
                    RETURN NEW;
                END IF;
            END IF;

            SELECT EXISTS (
                SELECT 1 FROM organization.deletion_execution execution
                JOIN organization.deletion_operation operation ON operation.id=execution.operation_id
                WHERE execution.transaction_id=txid_current()
                  AND operation.organization_id=tenant AND operation.state='deleting'
                  AND operation.lease_token=execution.lease_token
                  AND operation.lease_until>clock_timestamp()
            ) INTO cleanup;
            IF cleanup AND TG_OP='INSERT' AND TG_ARGV[1] IN ('derived_parent','json_tenant') THEN RETURN NULL; END IF;
            IF NOT cleanup OR TG_OP='INSERT' THEN
                RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='organization deletion fenced';
            END IF;
        END IF;
    END LOOP;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_refresh_guards() RETURNS void LANGUAGE plpgsql AS $$
DECLARE scope record; relation oid; actual_type text; BEGIN
    FOR scope IN
        SELECT relation_name,tenant_column reference_column,ownership_kind,owner_column_type reference_type FROM organization.deletion_sql_scope
        UNION ALL
        SELECT relation_name,reference_column,CASE WHEN suppress_cleanup_insert THEN 'derived_parent' ELSE 'parent' END,reference_type FROM organization.deletion_parent_scope
    LOOP
        relation:=to_regclass(scope.relation_name);
        IF relation IS NULL THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion registry relation missing',DETAIL=scope.relation_name; END IF;
        SELECT format_type(atttypid,atttypmod) INTO actual_type FROM pg_attribute
        WHERE attrelid=relation AND attname=scope.reference_column AND attnum>0 AND NOT attisdropped;
        IF actual_type IS DISTINCT FROM scope.reference_type THEN
            RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion registry schema changed',DETAIL=scope.relation_name;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=relation AND tgname='organization_deletion_fence' AND NOT tgisinternal) THEN
            EXECUTE format('CREATE TRIGGER organization_deletion_fence BEFORE INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION organization.fn_deletion_guard(%L,%L,%L)',scope.relation_name,scope.reference_column,scope.ownership_kind,scope.relation_name);
        END IF;
    END LOOP;
END;
$$;
SELECT organization.fn_deletion_refresh_guards();
DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT * FROM (VALUES ('backup','backup_units'),('firmware','firmware_units'),('certificate','certificate_pushes'),('credential','credential_pushes')) mapping(kind,units) LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON organization.%I','event_journal_'||scope.units,scope.units);
        EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON organization.%I FOR EACH ROW WHEN (organization.fn_deletion_job_events_allowed(NEW.tenant_id)) EXECUTE FUNCTION fm.fn_event_journal_job_trigger(%L,''unit'')','event_journal_'||scope.units,scope.units,scope.kind);
    END LOOP;
END; $$;

DO $$ DECLARE unit_table text; BEGIN
    FOREACH unit_table IN ARRAY ARRAY['backup_units','firmware_units','certificate_pushes','credential_pushes'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_job_settled ON organization.%I',unit_table);
        EXECUTE format('CREATE TRIGGER organization_deletion_job_settled AFTER UPDATE ON organization.%I FOR EACH ROW EXECUTE FUNCTION organization.fn_deletion_job_settled()',unit_table);
    END LOOP;
END; $$;

DROP TRIGGER IF EXISTS organization_deletion_fence ON organization.user_group_memberships;
CREATE TRIGGER organization_deletion_fence BEFORE INSERT OR UPDATE OR DELETE ON organization.user_group_memberships
FOR EACH ROW EXECUTE FUNCTION organization.fn_deletion_guard('group_id');

CREATE OR REPLACE FUNCTION organization.fn_deletion_operation_json(operation organization.deletion_operation)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('id',operation.id,'organizationId',operation.organization_id,
        'kind','organization_deletion','scopeVersion',2,'state',operation.state,
        'stage',CASE WHEN operation.state='active_data_deleted' THEN 'active_data_deleted' WHEN operation.state='awaiting_handlers' THEN 'sql_core_deleted' ELSE 'pending_sql' END,'backupDisposition','pending_policy','failureCode',operation.failure_code,
        'requestedBy',operation.requested_by,'requestedAt',operation.requested_at,
        'cancelledBy',NULL,'cancelledAt',NULL);
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_request_admit(
    p_organization_id text,p_actor_id text,p_key_digest text,p_intent_digest text,
    p_organization_name text DEFAULT NULL,p_verified_issuer text DEFAULT NULL,
    p_activation_ready boolean DEFAULT false,p_recovery_digest text DEFAULT NULL
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; current_name text; scope record; readiness jsonb; pending_move boolean; BEGIN
    IF p_organization_name IS NULL THEN
        RETURN QUERY SELECT jsonb_build_object('error','legacy_consent_rejected'); RETURN;
    END IF;
    IF p_organization_id IS NULL OR length(p_organization_id) NOT BETWEEN 1 AND 120
        OR p_actor_id IS NULL OR length(p_actor_id) NOT BETWEEN 1 AND 120
        OR p_key_digest IS NULL OR p_key_digest !~ '^[a-f0-9]{64}$'
        OR p_intent_digest IS NULL OR p_intent_digest !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid deletion intent';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('service-user-move-deletion',0));
    PERFORM organization.fn_tenant_admins_lock(p_organization_id::varchar);
    PERFORM pg_advisory_xact_lock(hashtextextended('organization-deletion:' || p_organization_id,0));
    IF NOT EXISTS (SELECT 1 FROM organization.deletion_owner WHERE organization_id=p_organization_id AND subject_id=p_actor_id)
        OR NOT EXISTS (SELECT 1 FROM organization.assignments WHERE tenant_id=p_organization_id AND subject_type='user' AND subject_id=p_actor_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
    END IF;
    SELECT name INTO current_name FROM organization.profile WHERE id=p_organization_id FOR UPDATE;
    IF current_name IS NULL OR current_name='' OR current_name IS DISTINCT FROM p_organization_name THEN
        RETURN QUERY SELECT jsonb_build_object('error','confirmation_mismatch'); RETURN;
    END IF;
    IF p_activation_ready IS DISTINCT FROM true OR p_verified_issuer IS NULL OR p_verified_issuer=''
        OR p_recovery_digest IS NULL THEN
        RETURN QUERY SELECT jsonb_build_object('error','activation_unavailable'); RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization.deletion_owner WHERE organization_id=p_organization_id AND verified_issuer=p_verified_issuer) THEN
        RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
    END IF;
    SELECT * INTO operation FROM organization.deletion_operation WHERE organization_id=p_organization_id;
    IF FOUND THEN
        IF operation.requested_by<>p_actor_id OR operation.key_digest<>p_key_digest THEN
            RETURN QUERY SELECT jsonb_build_object('error','pending_request_exists');
        ELSIF operation.intent_digest<>p_intent_digest OR operation.verified_issuer<>p_verified_issuer OR operation.recovery_digest<>p_recovery_digest THEN
            RETURN QUERY SELECT jsonb_build_object('error','idempotency_conflict');
        ELSE RETURN QUERY SELECT jsonb_build_object('request',organization.fn_deletion_operation_json(operation)); END IF;
        RETURN;
    END IF;
    IF to_regclass('organization.service_user_token_fence') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS(SELECT 1 FROM organization.service_user_token_fence WHERE operation_id IS NOT NULL)' INTO pending_move;
        IF pending_move THEN
            RETURN QUERY SELECT jsonb_build_object('error','scope_unavailable','reason','service_user_move_pending'); RETURN;
        END IF;
    END IF;
    SELECT checked.result INTO readiness FROM organization.fn_deletion_scope_readiness(p_organization_id) checked;
    IF readiness->>'ready' IS DISTINCT FROM 'true' THEN
        RETURN QUERY SELECT jsonb_build_object('error','scope_unavailable','reason',readiness->>'reason'); RETURN;
    END IF;
    PERFORM organization.fn_deletion_prepare_jobs(p_organization_id);
    INSERT INTO organization.deletion_operation(organization_id,requested_by,verified_issuer,key_digest,intent_digest,recovery_digest)
    VALUES(p_organization_id,p_actor_id,p_verified_issuer,p_key_digest,p_intent_digest,p_recovery_digest) RETURNING * INTO operation;
    INSERT INTO organization.deletion_lifecycle(organization_id,state,generation) VALUES(p_organization_id,'deleting',operation.generation);
    INSERT INTO organization.deletion_resource(operation_id,device_id,external_id) SELECT operation.id,id,external_id FROM device.list WHERE organization_id=p_organization_id;
    INSERT INTO organization.deletion_resource(operation_id,device_id,external_id)
    SELECT operation.id,device_id,external_id FROM device.access_deleted WHERE organization_key=p_organization_id
    ON CONFLICT (operation_id,device_id) DO NOTHING;
    FOR scope IN SELECT * FROM organization.deletion_parent_scope LOOP
        EXECUTE format('INSERT INTO organization.deletion_parent_resource(operation_id,relation_name,key_value) SELECT $2,$3,key_value FROM (%s) captured(key_value)',scope.capture_query)
        USING p_organization_id,operation.id,scope.relation_name;
    END LOOP;
    INSERT INTO organization.deletion_step(operation_id,name)
    SELECT operation.id,unnest(ARRAY['sql_core','archives','provider','redis','delayed_writers','restore']);
    RETURN QUERY SELECT jsonb_build_object('request',organization.fn_deletion_operation_json(operation));
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_claim() RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; BEGIN
    PERFORM organization.fn_deletion_refresh_guards();
    SELECT * INTO operation FROM organization.deletion_operation
    WHERE state IN ('deleting','awaiting_handlers') AND (lease_until IS NULL OR lease_until<clock_timestamp())
    ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
    IF NOT FOUND THEN RETURN QUERY SELECT NULL::jsonb; RETURN; END IF;
    UPDATE organization.deletion_operation SET lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds',attempts=attempts+1
    WHERE id=operation.id RETURNING * INTO operation;
    RETURN QUERY SELECT jsonb_build_object('operationId',operation.id,'leaseToken',operation.lease_token,'organizationId',operation.organization_id,'generation',operation.generation,'state',operation.state,'journalAcknowledged',operation.journal_acknowledged_at IS NOT NULL,'activityCount',(SELECT count(*) FROM organization.deletion_activity WHERE organization_id=operation.organization_id),'steps',(SELECT jsonb_object_agg(name,state) FROM organization.deletion_step WHERE operation_id=operation.id));
END;
$$;

CREATE TABLE IF NOT EXISTS organization.deletion_activity (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id text NOT NULL,
    kind text NOT NULL CHECK(kind IN ('file','dispatch','provider','stream','export')),
    instance_id text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS deletion_activity_organization ON organization.deletion_activity(organization_id);
CREATE OR REPLACE FUNCTION organization.fn_deletion_writable(p_organization_id text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$ BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:' || p_organization_id,0));
    RETURN QUERY SELECT jsonb_build_object('writable',EXISTS(SELECT 1 FROM organization.profile WHERE id=p_organization_id)
        AND NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_organization_id));
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_activity_begin(p_organization_id text,p_kind text,p_instance_id text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$ DECLARE activity uuid; BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:' || p_organization_id,0));
    IF EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_organization_id)
        OR NOT EXISTS(SELECT 1 FROM organization.profile WHERE id=p_organization_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','organization_deletion_fenced'); RETURN;
    END IF;
    INSERT INTO organization.deletion_activity(organization_id,kind,instance_id) VALUES(p_organization_id,p_kind,p_instance_id) RETURNING id INTO activity;
    RETURN QUERY SELECT jsonb_build_object('activityId',activity);
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_activity_end(p_activity_id uuid,p_organization_id text)
RETURNS TABLE(result jsonb) LANGUAGE sql AS $$
    WITH removed AS (DELETE FROM organization.deletion_activity WHERE id=p_activity_id AND organization_id=p_organization_id RETURNING id)
    SELECT jsonb_build_object('ended',EXISTS(SELECT 1 FROM removed));
$$;

CREATE TABLE IF NOT EXISTS organization.deletion_journal_binding (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    deployment_id text NOT NULL CHECK(length(deployment_id) BETWEEN 1 AND 200),
    bucket text NOT NULL CHECK(length(bucket) BETWEEN 3 AND 222)
);

CREATE OR REPLACE FUNCTION organization.fn_deletion_journal_binding(p_deployment_id text DEFAULT NULL,p_bucket text DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE binding organization.deletion_journal_binding; BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('organization-deletion-journal-binding',0));
    SELECT * INTO binding FROM organization.deletion_journal_binding WHERE singleton;
    IF p_deployment_id IS NOT NULL OR p_bucket IS NOT NULL THEN
        IF p_deployment_id IS NULL OR p_bucket IS NULL OR length(p_deployment_id) NOT BETWEEN 1 AND 200 OR length(p_bucket) NOT BETWEEN 3 AND 222 THEN
            RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion journal binding';
        END IF;
        IF FOUND AND (binding.deployment_id<>p_deployment_id OR binding.bucket<>p_bucket) THEN
            RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion journal binding mismatch';
        END IF;
        INSERT INTO organization.deletion_journal_binding(deployment_id,bucket) VALUES(p_deployment_id,p_bucket)
        ON CONFLICT(singleton) DO NOTHING;
        SELECT * INTO binding FROM organization.deletion_journal_binding WHERE singleton;
    END IF;
    RETURN QUERY SELECT jsonb_build_object('required',binding.singleton IS NOT NULL,'deploymentId',binding.deployment_id,'bucket',binding.bucket);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_journal_record(p_operation_id uuid,p_lease_token uuid)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; deployment text; record_text text; BEGIN
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=p_operation_id FOR UPDATE;
    IF NOT FOUND OR operation.lease_token IS DISTINCT FROM p_lease_token OR operation.lease_until<=clock_timestamp() THEN
        RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN;
    END IF;
    SELECT deployment_id INTO deployment FROM organization.deletion_journal_binding WHERE singleton;
    IF deployment IS NULL THEN RETURN QUERY SELECT jsonb_build_object('error','journal_unconfigured'); RETURN; END IF;
    record_text:=jsonb_build_object('schemaVersion',1,'deploymentId',deployment,
        'organizationId',operation.organization_id,'operationId',operation.id,'generation',operation.generation,
        'scopeVersion',2,'requestedBy',operation.requested_by,'verifiedIssuer',operation.verified_issuer,
        'keyDigest',operation.key_digest,'intentDigest',operation.intent_digest,'recoveryDigest',operation.recovery_digest,
        'requestedAt',to_char(operation.requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))::text;
    IF operation.journal_record IS NOT NULL AND operation.journal_record<>record_text THEN
        RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion journal immutable record mismatch';
    END IF;
    UPDATE organization.deletion_operation SET journal_record=record_text,journal_sha256=encode(sha256(convert_to(record_text,'UTF8')),'hex') WHERE id=operation.id RETURNING * INTO operation;
    RETURN QUERY SELECT jsonb_build_object('recordText',operation.journal_record,'recordSha256',operation.journal_sha256,'generation',operation.generation);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_journal_ack(
    p_operation_id uuid,p_lease_token uuid,p_generation uuid,p_record_sha256 text,p_object_generation text
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; BEGIN
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=p_operation_id FOR UPDATE;
    IF NOT FOUND OR operation.lease_token IS DISTINCT FROM p_lease_token OR operation.lease_until<=clock_timestamp() THEN
        RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN;
    END IF;
    IF operation.generation<>p_generation OR operation.journal_sha256 IS DISTINCT FROM p_record_sha256
        OR p_record_sha256 IS NULL OR p_record_sha256 !~ '^[a-f0-9]{64}$'
        OR p_object_generation IS NULL OR p_object_generation !~ '^[0-9]{1,30}$' THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion journal acknowledgment';
    END IF;
    UPDATE organization.deletion_operation SET journal_object_generation=p_object_generation,journal_acknowledged_at=clock_timestamp() WHERE id=operation.id;
    UPDATE organization.deletion_step SET state='succeeded',acknowledged_at=clock_timestamp() WHERE operation_id=operation.id AND name='restore';
    RETURN QUERY SELECT jsonb_build_object('acknowledged',true);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_restore_replay(
    p_record_text text,p_record_sha256 text,p_deployment_id text,p_force boolean DEFAULT false
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE record jsonb; operation organization.deletion_operation; scope record; bound text; replay_operation_id uuid; tenant text; generation_id uuid; BEGIN
    IF p_record_text IS NULL OR octet_length(p_record_text)>16384 OR p_record_sha256 IS NULL
        OR encode(sha256(convert_to(p_record_text,'UTF8')),'hex')<>p_record_sha256 THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion journal record digest';
    END IF;
    record:=p_record_text::jsonb;
    SELECT deployment_id INTO bound FROM organization.deletion_journal_binding WHERE singleton;
    IF bound IS NULL OR bound IS DISTINCT FROM p_deployment_id OR record->>'deploymentId' IS DISTINCT FROM bound THEN
        RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion journal deployment mismatch';
    END IF;
    IF jsonb_typeof(record)<>'object' OR record->>'schemaVersion'<>'1' OR record->>'scopeVersion'<>'2'
        OR (SELECT count(*) FROM jsonb_object_keys(record))<>12
        OR length(record->>'organizationId') NOT BETWEEN 1 AND 120
        OR length(record->>'requestedBy') NOT BETWEEN 1 AND 120
        OR length(record->>'verifiedIssuer') NOT BETWEEN 1 AND 2048
        OR record->>'keyDigest' !~ '^[a-f0-9]{64}$' OR record->>'intentDigest' !~ '^[a-f0-9]{64}$'
        OR record->>'recoveryDigest' !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion journal record';
    END IF;
    replay_operation_id:=(record->>'operationId')::uuid; tenant:=record->>'organizationId'; generation_id:=(record->>'generation')::uuid;
    IF replay_operation_id IS NULL OR generation_id IS NULL OR tenant IS NULL OR record->>'requestedAt' IS NULL
        OR record->>'requestedBy' IS NULL OR record->>'verifiedIssuer' IS NULL
        OR record->>'keyDigest' IS NULL OR record->>'intentDigest' IS NULL OR record->>'recoveryDigest' IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='incomplete deletion journal record';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('organization-deletion:' || tenant,0));
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=replay_operation_id OR organization_id=tenant FOR UPDATE;
    IF FOUND THEN
        IF operation.id<>replay_operation_id OR operation.organization_id<>tenant OR operation.generation<>generation_id
            OR operation.requested_by<>record->>'requestedBy' OR operation.verified_issuer<>record->>'verifiedIssuer'
            OR operation.key_digest<>record->>'keyDigest' OR operation.intent_digest<>record->>'intentDigest'
            OR operation.recovery_digest<>record->>'recoveryDigest' THEN
            RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion journal operation mismatch';
        END IF;
        IF NOT p_force THEN
            RETURN QUERY SELECT jsonb_build_object('operationId',replay_operation_id,'organizationId',tenant,'generation',generation_id,'replayed',true); RETURN;
        END IF;
    ELSE
        INSERT INTO organization.deletion_operation(id,organization_id,generation,requested_by,verified_issuer,key_digest,intent_digest,recovery_digest,requested_at,journal_record,journal_sha256)
        VALUES(replay_operation_id,tenant,generation_id,record->>'requestedBy',record->>'verifiedIssuer',record->>'keyDigest',record->>'intentDigest',record->>'recoveryDigest',(record->>'requestedAt')::timestamptz,p_record_text,p_record_sha256);
    END IF;
    IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant AND generation<>generation_id) THEN
        RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion journal lifecycle mismatch';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
        PERFORM organization.fn_deletion_prepare_jobs(tenant);
    END IF;
    INSERT INTO organization.deletion_lifecycle(organization_id,state,generation) VALUES(tenant,'deleting',generation_id)
    ON CONFLICT(organization_id) DO UPDATE SET state='deleting';
    UPDATE organization.deletion_operation SET state='deleting',lease_token=NULL,lease_until=NULL,
        journal_record=p_record_text,journal_sha256=p_record_sha256 WHERE id=replay_operation_id;
    INSERT INTO organization.deletion_resource(operation_id,device_id,external_id)
    SELECT replay_operation_id,id,external_id FROM device.list WHERE organization_id=tenant
    ON CONFLICT(operation_id,device_id) DO UPDATE SET sql_deleted=false;
    FOR scope IN SELECT * FROM organization.deletion_parent_scope LOOP
        EXECUTE format('INSERT INTO organization.deletion_parent_resource(operation_id,relation_name,key_value) SELECT $2,$3,key_value FROM (%s) captured(key_value) ON CONFLICT DO NOTHING',scope.capture_query)
        USING tenant,replay_operation_id,scope.relation_name;
    END LOOP;
    INSERT INTO organization.deletion_step(operation_id,name) SELECT replay_operation_id,unnest(ARRAY['sql_core','archives','provider','redis','delayed_writers','restore'])
    ON CONFLICT(operation_id,name) DO UPDATE SET state='pending',acknowledged_at=NULL;
    RETURN QUERY SELECT jsonb_build_object('operationId',replay_operation_id,'organizationId',tenant,'generation',generation_id,'replayed',true);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_scope_readiness(p_organization_id text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql STABLE AS $$ BEGIN
    IF p_organization_id !~ '^[A-Za-z0-9_-]{1,120}$' THEN
        RETURN QUERY SELECT jsonb_build_object('ready',false,'reason','organization_identifier_unsupported'); RETURN;
    END IF;
    IF EXISTS(SELECT 1 FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
        WHERE relation.relkind IN ('r','p') AND namespace.nspname IN ('organization','device','device_em','device_sensor','fm','logging','notifications','ui')
        AND relation.relname NOT LIKE 'deletion_%'
        AND namespace.nspname||'.'||relation.relname NOT IN ('device.access_deleted','device.connection_epoch','device.deleted_external_identity','device.device_organization','device.status_batch_receipt','device_em.energy_15min_backfill_log','device_em.energy_cost_watermark','device_em.energy_revision','device_em.energy_total_watermark','device_em.stats_expiry','device_em.stats_retention','device_em.stats_retention_legacy','device_sensor.capture_batch_receipt','device_sensor.capture_watermark','fm.energy_preset','fm.energy_preset_classification','logging.audit_export_tickets','logging.audit_exports','logging.erased_audit_actor','logging.report_performance_observation','logging.t_history','notifications.tokens','organization.export_job','organization.group_type_policy','organization.list','organization.pat_revoke_schedule','organization.service_user_token_fence','organization.system_runtime_config','organization.user_group_memberships','organization.zitadel_action_inbox','ui.config','ui.dashboard_item_type','ui.menu')
        AND NOT EXISTS(SELECT 1 FROM organization.deletion_sql_scope WHERE relation_name=namespace.nspname||'.'||relation.relname)
        AND NOT EXISTS(SELECT 1 FROM organization.deletion_parent_scope WHERE relation_name=namespace.nspname||'.'||relation.relname)) THEN
        RETURN QUERY SELECT jsonb_build_object('ready',false,'reason','unclassified_sql_relation'); RETURN;
    END IF;
    IF EXISTS(SELECT 1 FROM organization.profile WHERE id<>p_organization_id AND regexp_replace(id,'[^a-zA-Z0-9._-]','_','g')=p_organization_id)
        OR EXISTS(SELECT 1 FROM logging.report_instances target
            JOIN logging.report_configs owner ON owner.id=target.report_config_id AND owner.organization_id=p_organization_id
            JOIN logging.report_instances foreign_instance ON foreign_instance.file_path=target.file_path AND foreign_instance.id<>target.id
            JOIN logging.report_configs foreign_owner ON foreign_owner.id=foreign_instance.report_config_id AND foreign_owner.organization_id IS DISTINCT FROM p_organization_id) THEN
        RETURN QUERY SELECT jsonb_build_object('ready',false,'reason','file_ownership_ambiguous'); RETURN;
    END IF;
    IF EXISTS(SELECT 1 FROM logging.audit_exports archive WHERE owner_id IN (
        SELECT subject_id FROM organization.assignments WHERE tenant_id=p_organization_id AND subject_type='user'
    )) THEN RETURN QUERY SELECT jsonb_build_object('ready',false,'reason','legacy_audit_export_ownership'); RETURN; END IF;
    RETURN QUERY SELECT jsonb_build_object('ready',true,'reason',NULL);
END; $$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_check_claim(p_operation_id uuid,p_lease_token uuid)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('valid',EXISTS(SELECT 1 FROM organization.deletion_operation operation
        JOIN organization.deletion_lifecycle lifecycle ON lifecycle.organization_id=operation.organization_id AND lifecycle.generation=operation.generation
        WHERE operation.id=p_operation_id AND operation.lease_token=p_lease_token AND operation.lease_until>clock_timestamp()
        AND operation.journal_acknowledged_at IS NOT NULL AND operation.state IN ('deleting','awaiting_handlers')));
$$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_renew(p_operation_id uuid,p_lease_token uuid)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$ BEGIN
    UPDATE organization.deletion_operation operation SET lease_until=clock_timestamp()+interval '60 seconds'
    WHERE operation.id=p_operation_id AND operation.lease_token=p_lease_token
        AND operation.lease_until>clock_timestamp() AND operation.journal_acknowledged_at IS NOT NULL
        AND operation.state IN ('deleting','awaiting_handlers')
        AND EXISTS(SELECT 1 FROM organization.deletion_lifecycle lifecycle WHERE lifecycle.organization_id=operation.organization_id AND lifecycle.generation=operation.generation)
        AND NOT EXISTS(SELECT 1 FROM organization.deletion_activity WHERE organization_id=operation.organization_id);
    RETURN QUERY SELECT jsonb_build_object('valid',FOUND);
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_resource_page(p_operation_id uuid,p_lease_token uuid,p_after integer DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql STABLE AS $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM organization.deletion_operation WHERE id=p_operation_id AND lease_token=p_lease_token AND lease_until>clock_timestamp()) THEN
        RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN;
    END IF;
    RETURN QUERY SELECT jsonb_build_object('resources',COALESCE(jsonb_agg(jsonb_build_object('deviceId',device_id,'externalId',external_id) ORDER BY device_id),'[]'::jsonb))
    FROM (SELECT device_id,external_id FROM organization.deletion_resource WHERE operation_id=p_operation_id AND (p_after IS NULL OR device_id>p_after) ORDER BY device_id LIMIT 512) bounded;
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_file_page(p_operation_id uuid,p_lease_token uuid,p_after text DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql STABLE AS $$ DECLARE tenant text; BEGIN
    SELECT organization_id INTO tenant FROM organization.deletion_operation WHERE id=p_operation_id AND lease_token=p_lease_token AND lease_until>clock_timestamp();
    IF NOT FOUND THEN RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN; END IF;
    RETURN QUERY SELECT jsonb_build_object('files',COALESCE(jsonb_agg(jsonb_build_object('key',key,'kind',kind,'path',file_path) ORDER BY key),'[]'::jsonb))
    FROM (SELECT * FROM (
        SELECT 'visual:'||id::text key,'visual' kind,file_path FROM device.visual_asset WHERE organization_id=tenant
        UNION ALL SELECT 'report:'||instance.id::text,'report',instance.file_path FROM logging.report_instances instance JOIN logging.report_configs owner ON owner.id=instance.report_config_id WHERE owner.organization_id=tenant
        UNION ALL SELECT 'floor:'||id::text,'floor',id::text FROM organization.locations WHERE organization_id=tenant
    ) files WHERE p_after IS NULL OR key>p_after ORDER BY key LIMIT 128) bounded;
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_step_ack(p_operation_id uuid,p_lease_token uuid,p_name text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$ DECLARE operation organization.deletion_operation; BEGIN
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=p_operation_id FOR UPDATE;
    IF NOT FOUND OR operation.lease_token IS DISTINCT FROM p_lease_token OR operation.lease_until<=clock_timestamp() OR operation.journal_acknowledged_at IS NULL THEN
        RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN;
    END IF;
    IF p_name NOT IN ('archives','provider','redis','delayed_writers') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion handler'; END IF;
    IF EXISTS(SELECT 1 FROM organization.deletion_activity WHERE organization_id=operation.organization_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','writers_active'); RETURN;
    END IF;
    UPDATE organization.deletion_step SET state='succeeded',acknowledged_at=clock_timestamp() WHERE operation_id=operation.id AND name=p_name;
    IF NOT EXISTS(SELECT 1 FROM organization.deletion_step WHERE operation_id=operation.id AND state<>'succeeded') THEN
        UPDATE organization.deletion_operation SET state='active_data_deleted',failure_code=NULL,lease_token=NULL,lease_until=NULL WHERE id=operation.id RETURNING * INTO operation;
        UPDATE organization.deletion_lifecycle SET state='active_data_deleted' WHERE organization_id=operation.organization_id;
    END IF;
    RETURN QUERY SELECT jsonb_build_object('request',organization.fn_deletion_operation_json(operation));
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_release(p_operation_id uuid,p_lease_token uuid,p_failure_code text DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$ BEGIN
    IF p_failure_code IS NOT NULL AND p_failure_code !~ '^[a-z_]{1,80}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid deletion failure code'; END IF;
    UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL,failure_code=p_failure_code
    WHERE id=p_operation_id AND lease_token=p_lease_token;
    RETURN QUERY SELECT jsonb_build_object('released',FOUND);
END; $$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_admission_fence(p_operation_id uuid,p_subject text,p_issuer text)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT jsonb_build_object('organizationId',organization_id,'generation',generation,
        'deviceIds',(SELECT COALESCE(jsonb_agg(device_id ORDER BY device_id),'[]'::jsonb) FROM organization.deletion_resource WHERE operation_id=operation.id))
        FROM organization.deletion_operation operation WHERE id=p_operation_id AND requested_by=p_subject AND verified_issuer=p_issuer),jsonb_build_object('error','not_found'));
$$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_fence_page(p_after uuid DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('fences',COALESCE(jsonb_agg(jsonb_build_object(
        'operationId',operation.id,'organizationId',operation.organization_id,'generation',operation.generation,
        'deviceIds',(SELECT COALESCE(jsonb_agg(device_id ORDER BY device_id),'[]'::jsonb) FROM organization.deletion_resource WHERE operation_id=operation.id)) ORDER BY operation.id),'[]'::jsonb))
    FROM (SELECT * FROM organization.deletion_operation WHERE p_after IS NULL OR id>p_after ORDER BY id LIMIT 128) operation;
$$;
CREATE OR REPLACE FUNCTION organization.fn_deletion_pending_count()
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('pending',(SELECT count(*) FROM organization.deletion_operation WHERE state<>'active_data_deleted')); $$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_delete_batch(p_operation_id uuid,p_relation_name text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; parent_scope organization.deletion_parent_scope;
    direct_scope organization.deletion_sql_scope; predicate text; chunk oid; removed integer; remaining boolean;
BEGIN
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=p_operation_id;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM organization.deletion_execution execution
        WHERE execution.transaction_id=txid_current() AND execution.operation_id=operation.id
        AND execution.lease_token=operation.lease_token AND operation.lease_until>clock_timestamp()) THEN
        RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='deletion execution required';
    END IF;
    SELECT * INTO parent_scope FROM organization.deletion_parent_scope WHERE relation_name=p_relation_name;
    IF FOUND THEN
        predicate:=format('%I IN (SELECT key_value::%s FROM organization.deletion_parent_resource WHERE operation_id=$2 AND relation_name=$3)',parent_scope.reference_column,parent_scope.reference_type);
    ELSE
        SELECT * INTO STRICT direct_scope FROM organization.deletion_sql_scope WHERE relation_name=p_relation_name;
        IF direct_scope.ownership_kind='json_tenant' THEN predicate:=format('%I->>''organization_id''=$1',direct_scope.tenant_column);
        ELSIF direct_scope.ownership_kind='device' THEN predicate:=format('%I IN (SELECT device_id FROM organization.deletion_resource WHERE operation_id=$2)',direct_scope.tenant_column);
        ELSE predicate:=format('%I=$1',direct_scope.tenant_column); END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM timescaledb_information.hypertables WHERE format('%I.%I',hypertable_schema,hypertable_name)=p_relation_name) THEN
        EXECUTE format('SELECT tableoid FROM %s WHERE %s LIMIT 1',p_relation_name,predicate)
        INTO chunk USING operation.organization_id,operation.id,p_relation_name;
        IF chunk IS NULL THEN RETURN jsonb_build_object('deleted',0,'remaining',false); END IF;
        -- Identical logical rows are removed together inside one chunk; compressed rows have no usable ctid.
        EXECUTE format('DELETE FROM %s target USING (SELECT to_jsonb(candidate) row_data FROM %s candidate WHERE tableoid=$4 AND (%s) LIMIT 5000) batch WHERE target.tableoid=$4 AND (%s) AND to_jsonb(target)=batch.row_data',p_relation_name,p_relation_name,predicate,predicate)
        USING operation.organization_id,operation.id,p_relation_name,chunk;
    ELSE
        EXECUTE format('DELETE FROM %s target USING (SELECT tableoid,ctid FROM %s WHERE %s LIMIT 5000) batch WHERE target.tableoid=batch.tableoid AND target.ctid=batch.ctid',p_relation_name,p_relation_name,predicate)
        USING operation.organization_id,operation.id,p_relation_name;
    END IF;
    GET DIAGNOSTICS removed=ROW_COUNT;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s WHERE %s)',p_relation_name,predicate)
    INTO remaining USING operation.organization_id,operation.id,p_relation_name;
    RETURN jsonb_build_object('deleted',removed,'remaining',remaining);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_sql_run(p_operation_id uuid,p_lease_token uuid)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE operation organization.deletion_operation; resource record; scope record; batch_result jsonb; pending boolean:=false; BEGIN
    SELECT * INTO operation FROM organization.deletion_operation WHERE id=p_operation_id FOR UPDATE;
    IF NOT FOUND OR operation.state<>'deleting' OR operation.lease_token IS DISTINCT FROM p_lease_token
        OR operation.lease_until<=clock_timestamp() THEN
        RETURN QUERY SELECT jsonb_build_object('error','stale_claim'); RETURN;
    END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('organization-deletion:' || operation.organization_id,0)) THEN
        RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='organization lifecycle contention';
    END IF;
    IF operation.journal_acknowledged_at IS NULL THEN
        UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL WHERE id=operation.id;
        RETURN QUERY SELECT jsonb_build_object('stage','pending_sql','state','deleting','waitingFor','journal'); RETURN;
    END IF;
    IF EXISTS(SELECT 1 FROM organization.deletion_activity WHERE organization_id=operation.organization_id) THEN
        UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL WHERE id=operation.id;
        RETURN QUERY SELECT jsonb_build_object('stage','pending_sql','state','deleting','waitingFor','writers'); RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization.deletion_step WHERE operation_id=operation.id AND name='archives' AND state='succeeded') THEN
        UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL WHERE id=operation.id;
        RETURN QUERY SELECT jsonb_build_object('stage','pending_sql','state','deleting','waitingFor','archives'); RETURN;
    END IF;
    INSERT INTO organization.deletion_execution VALUES(txid_current(),operation.id,p_lease_token);
    FOR scope IN SELECT * FROM organization.deletion_parent_scope ORDER BY delete_order DESC,relation_name::text LOOP
        batch_result:=organization.fn_deletion_delete_batch(operation.id,scope.relation_name);
        IF (batch_result->>'remaining')::boolean THEN pending:=true; EXIT; END IF;
    END LOOP;
    FOR scope IN SELECT * FROM organization.deletion_sql_scope
        WHERE relation_name NOT IN ('organization.profile'::text,'device.list'::text,
            'organization.deletion_owner'::text,'organization.assignments'::text,
            'organization.user_groups'::text,'organization.personas'::text,'organization.authz_audit'::text)
        AND NOT pending
        ORDER BY delete_order DESC,relation_name::text
    LOOP
        batch_result:=organization.fn_deletion_delete_batch(operation.id,scope.relation_name);
        IF (batch_result->>'remaining')::boolean THEN pending:=true; EXIT; END IF;
    END LOOP;
    IF pending THEN
        IF operation.lease_until<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='deletion claim expired'; END IF;
        DELETE FROM organization.deletion_execution WHERE transaction_id=txid_current();
        UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL WHERE id=operation.id;
        RETURN QUERY SELECT jsonb_build_object('stage','pending_sql','state','deleting'); RETURN;
    END IF;
    FOR resource IN SELECT * FROM organization.deletion_resource WHERE operation_id=operation.id AND NOT sql_deleted ORDER BY device_id LIMIT 32 LOOP
        IF EXISTS (SELECT 1 FROM device.list WHERE id=resource.device_id AND organization_id IS DISTINCT FROM operation.organization_id) THEN
            RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='captured device ownership changed';
        END IF;
        DELETE FROM device.virtual_metadata
        WHERE organization_id=operation.organization_id AND host_device_id=resource.device_id;
        PERFORM device.fn_full_delete(resource.device_id);
        UPDATE organization.deletion_resource SET sql_deleted=true WHERE operation_id=operation.id AND device_id=resource.device_id;
    END LOOP;
    IF EXISTS (SELECT 1 FROM organization.deletion_resource WHERE operation_id=operation.id AND NOT sql_deleted) THEN
        IF operation.lease_until<=clock_timestamp() THEN
            RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='deletion claim expired';
        END IF;
        DELETE FROM organization.deletion_execution WHERE transaction_id=txid_current();
        UPDATE organization.deletion_operation SET lease_token=NULL,lease_until=NULL WHERE id=operation.id;
        RETURN QUERY SELECT jsonb_build_object('stage','pending_sql','state','deleting'); RETURN;
    END IF;
    DELETE FROM organization.assignments WHERE tenant_id=operation.organization_id;
    DELETE FROM organization.user_group_memberships WHERE group_id IN (SELECT id FROM organization.user_groups WHERE tenant_id=operation.organization_id);
    DELETE FROM organization.user_groups WHERE tenant_id=operation.organization_id;
    DELETE FROM organization.personas WHERE tenant_id=operation.organization_id;
    DELETE FROM organization.authz_audit WHERE tenant_id=operation.organization_id;
    DELETE FROM organization.deletion_owner WHERE organization_id=operation.organization_id;
    DELETE FROM organization.profile WHERE id=operation.organization_id;
    DELETE FROM device.access_deleted WHERE organization_key=operation.organization_id;
    DELETE FROM logging.t_history history WHERE EXISTS (
        SELECT 1 FROM organization.deletion_sql_scope registered
        JOIN pg_class relation ON relation.oid=to_regclass(registered.relation_name)
        JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
        WHERE history.schemaname=namespace.nspname AND history.tabname=relation.relname
        AND CASE WHEN registered.ownership_kind='tenant' THEN
            history.new_val->>registered.tenant_column::text=operation.organization_id OR history.old_val->>registered.tenant_column::text=operation.organization_id
        ELSE EXISTS (SELECT 1 FROM organization.deletion_resource captured WHERE captured.operation_id=operation.id
            AND (history.new_val->>registered.tenant_column::text=captured.device_id::text OR history.old_val->>registered.tenant_column::text=captured.device_id::text)) END
    );
    IF operation.lease_until<=clock_timestamp() THEN
        RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='deletion claim expired';
    END IF;
    UPDATE organization.deletion_step SET state='succeeded',acknowledged_at=clock_timestamp() WHERE operation_id=operation.id AND name='sql_core';
    UPDATE organization.deletion_lifecycle SET state='sql_core_deleted' WHERE organization_id=operation.organization_id;
    DELETE FROM organization.deletion_execution WHERE transaction_id=txid_current();
    UPDATE organization.deletion_operation SET state='awaiting_handlers' WHERE id=operation.id RETURNING * INTO operation;
    RETURN QUERY SELECT organization.fn_deletion_operation_json(operation);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_receipt(p_operation_id uuid,p_subject text,p_issuer text)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT jsonb_build_object('request',organization.fn_deletion_operation_json(operation))
        FROM organization.deletion_operation operation
        WHERE id=p_operation_id AND requested_by=p_subject AND verified_issuer=p_issuer),jsonb_build_object('error','not_found'));
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_receipt_recover(
    p_subject text,p_issuer text,p_recovery_digest text,p_limit integer DEFAULT 20,p_cursor uuid DEFAULT NULL
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql STABLE AS $$
DECLARE cursor_time timestamptz; page jsonb; next_cursor uuid; BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid deletion receipt page size';
    END IF;
    IF p_cursor IS NOT NULL THEN
        SELECT requested_at INTO cursor_time FROM organization.deletion_operation
        WHERE id=p_cursor AND requested_by=p_subject AND verified_issuer=p_issuer AND recovery_digest=p_recovery_digest;
        IF NOT FOUND THEN RETURN QUERY SELECT jsonb_build_object('error','not_found'); RETURN; END IF;
    END IF;
    SELECT COALESCE(jsonb_agg(item ORDER BY requested_at DESC,id DESC),'[]'::jsonb) INTO page FROM (
        SELECT id,requested_at,organization.fn_deletion_operation_json(operation) item
        FROM organization.deletion_operation operation
        WHERE requested_by=p_subject AND verified_issuer=p_issuer AND recovery_digest=p_recovery_digest
        AND (p_cursor IS NULL OR (requested_at,id)<(cursor_time,p_cursor))
        ORDER BY requested_at DESC,id DESC LIMIT p_limit+1
    ) bounded;
    IF jsonb_array_length(page)>p_limit THEN next_cursor:=(page->(p_limit-1)->>'id')::uuid; page:=page-p_limit; END IF;
    RETURN QUERY SELECT jsonb_build_object('operations',page,'nextCursor',next_cursor);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_request_list(
    p_organization_id text,p_limit integer DEFAULT 20,p_cursor uuid DEFAULT NULL,p_actor_id text DEFAULT NULL
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE page jsonb; cursor_time timestamptz; next_cursor uuid; BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid deletion page size';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization.deletion_owner WHERE organization_id=p_organization_id AND subject_id=p_actor_id) THEN
        RETURN QUERY SELECT jsonb_build_object('error','owner_required'); RETURN;
    END IF;
    IF p_cursor IS NOT NULL THEN
        SELECT requested_at INTO cursor_time FROM organization.deletion_operation WHERE organization_id=p_organization_id AND id=p_cursor;
        IF NOT FOUND THEN SELECT requested_at INTO cursor_time FROM organization.deletion_request WHERE organization_id=p_organization_id AND id=p_cursor; END IF;
        IF NOT FOUND THEN RETURN QUERY SELECT jsonb_build_object('error','not_found'); RETURN; END IF;
    END IF;
    SELECT COALESCE(jsonb_agg(item ORDER BY requested_at DESC,id DESC),'[]'::jsonb) INTO page FROM (
        SELECT * FROM (
            SELECT id,requested_at,organization.fn_deletion_operation_json(operation) item FROM organization.deletion_operation operation WHERE organization_id=p_organization_id
            UNION ALL
            SELECT id,requested_at,organization.fn_deletion_request_json(request) FROM organization.deletion_request request WHERE organization_id=p_organization_id
        ) records WHERE p_cursor IS NULL OR (requested_at,id)<(cursor_time,p_cursor)
        ORDER BY requested_at DESC,id DESC LIMIT p_limit+1
    ) bounded;
    IF jsonb_array_length(page)>p_limit THEN next_cursor:=(page->(p_limit-1)->>'id')::uuid; page:=page-p_limit; END IF;
    RETURN QUERY SELECT jsonb_build_object('requests',page,'nextCursor',next_cursor);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_origin_keep(p_device int[],p_organization_id text[])
RETURNS boolean[] LANGUAGE plpgsql AS $$ DECLARE tenant text; kept boolean[]; BEGIN
    IF cardinality(p_device) IS DISTINCT FROM cardinality(p_organization_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='origin arrays must have equal lengths';
    END IF;
    FOR tenant IN SELECT DISTINCT value FROM unnest(p_organization_id) value WHERE value IS NOT NULL ORDER BY value LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
    END LOOP;
    PERFORM id FROM device.list WHERE id=ANY(p_device) ORDER BY external_id,id FOR NO KEY UPDATE;
    SELECT COALESCE(array_agg(EXISTS(SELECT 1 FROM device.list owner
        JOIN organization.profile profile ON profile.id=owner.organization_id
        WHERE owner.id=origin.device AND owner.organization_id=origin.organization_id
        AND NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=origin.organization_id)) ORDER BY origin.ord),'{}'::boolean[])
    INTO kept FROM unnest(p_device,p_organization_id) WITH ORDINALITY origin(device,organization_id,ord);
    RETURN kept;
END; $$;
CREATE OR REPLACE FUNCTION device.fn_add_batch_organization_fenced(
    p_entries JSONB,
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN
) RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE ids int[]; origins text[]; kept boolean[]; filtered jsonb; BEGIN
    SELECT COALESCE(array_agg(owner.id ORDER BY entry.ord),'{}'::int[]),COALESCE(array_agg(entry.value->>'organization_id' ORDER BY entry.ord),'{}'::text[])
    INTO ids,origins FROM jsonb_array_elements(p_entries) WITH ORDINALITY entry(value,ord)
    LEFT JOIN device.list owner ON owner.external_id=entry.value->>'external_id';
    kept:=organization.fn_deletion_origin_keep(ids,origins);
    SELECT COALESCE(jsonb_agg(value ORDER BY ord),'[]'::jsonb) INTO filtered
    FROM jsonb_array_elements(p_entries) WITH ORDINALITY entry(value,ord) WHERE kept[ord];
    RETURN QUERY SELECT * FROM device.fn_add_batch_fenced(filtered,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce);
END; $$;
CREATE OR REPLACE FUNCTION device_sensor.fn_append_capture_batches_organization_fenced(
    p_batch_ids          VARCHAR(100)[],
    p_numeric_batch_ids  VARCHAR(100)[],
    p_numeric_device     INT[],
    p_numeric_source     VARCHAR(12)[],
    p_numeric_kind       VARCHAR(24)[],
    p_numeric_channel    SMALLINT[],
    p_numeric_ts         BIGINT[],
    p_numeric_val        REAL[],
    p_event_batch_ids    VARCHAR(100)[],
    p_event_device       INT[],
    p_event_source       VARCHAR(12)[],
    p_event_kind         VARCHAR(24)[],
    p_event_channel      SMALLINT[],
    p_event_ts           BIGINT[],
    p_event_state        SMALLINT[],
    p_event_observation  TEXT[]
,p_numeric_organization_id text[],p_event_organization_id text[]) RETURNS JSONB LANGUAGE plpgsql AS $$ DECLARE keep_numeric boolean[]; keep_event boolean[]; BEGIN
    keep_numeric:=organization.fn_deletion_origin_keep(p_numeric_device,p_numeric_organization_id);
    keep_event:=organization.fn_deletion_origin_keep(p_event_device,p_event_organization_id);
    p_numeric_batch_ids:=device.fn_keep(p_numeric_batch_ids,keep_numeric);
    p_numeric_device:=device.fn_keep(p_numeric_device,keep_numeric);
    p_numeric_source:=device.fn_keep(p_numeric_source,keep_numeric);
    p_numeric_kind:=device.fn_keep(p_numeric_kind,keep_numeric);
    p_numeric_channel:=device.fn_keep(p_numeric_channel,keep_numeric);
    p_numeric_ts:=device.fn_keep(p_numeric_ts,keep_numeric);
    p_numeric_val:=device.fn_keep(p_numeric_val,keep_numeric);
    p_event_batch_ids:=device.fn_keep(p_event_batch_ids,keep_event);
    p_event_device:=device.fn_keep(p_event_device,keep_event);
    p_event_source:=device.fn_keep(p_event_source,keep_event);
    p_event_kind:=device.fn_keep(p_event_kind,keep_event);
    p_event_channel:=device.fn_keep(p_event_channel,keep_event);
    p_event_ts:=device.fn_keep(p_event_ts,keep_event);
    p_event_state:=device.fn_keep(p_event_state,keep_event);
    p_event_observation:=device.fn_keep(p_event_observation,keep_event);
    RETURN device_sensor.fn_append_capture_batches_with_observation(p_batch_ids,p_numeric_batch_ids,p_numeric_device,p_numeric_source,p_numeric_kind,p_numeric_channel,p_numeric_ts,p_numeric_val,p_event_batch_ids,p_event_device,p_event_source,p_event_kind,p_event_channel,p_event_ts,p_event_state,p_event_observation);
END; $$;
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_organization_fenced(
    p_device           INT[],
    p_tag              VARCHAR(30)[],
    p_domain           VARCHAR(16)[],
    p_phase            VARCHAR(1)[],
    p_channel          SMALLINT[],
    p_ts               BIGINT[],
    p_val              REAL[],
    p_source           VARCHAR(16),
    p_sync_device      INT[],
    p_sync_created     BIGINT[],
    p_sync_channel     INT[],
    p_period           INT[],
    p_gap_device       INT[],
    p_gap_channel      INT[],
    p_gap_from         BIGINT[],
    p_gap_to           BIGINT[],
    p_close_grace_ms   INT,
    p_late_debounce_ms INT,
    p_fence_device     INT[],
    p_fence_id         TEXT[],
    p_fence_epoch      BIGINT[],
    p_fence_lease      UUID[],
    p_enforce          BOOLEAN,
    p_grace_ms         INTEGER
,p_organization_id text[],p_sync_organization_id text[],p_gap_organization_id text[]) RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE keep_rows boolean[]; keep_sync boolean[]; keep_gap boolean[]; BEGIN
    keep_rows:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    keep_sync:=organization.fn_deletion_origin_keep(p_sync_device,p_sync_organization_id);
    keep_gap:=organization.fn_deletion_origin_keep(p_gap_device,p_gap_organization_id);
    p_device:=device.fn_keep(p_device,keep_rows);
    p_tag:=device.fn_keep(p_tag,keep_rows);
    p_domain:=device.fn_keep(p_domain,keep_rows);
    p_phase:=device.fn_keep(p_phase,keep_rows);
    p_channel:=device.fn_keep(p_channel,keep_rows);
    p_ts:=device.fn_keep(p_ts,keep_rows);
    p_val:=device.fn_keep(p_val,keep_rows);
    p_sync_device:=device.fn_keep(p_sync_device,keep_sync);
    p_sync_created:=device.fn_keep(p_sync_created,keep_sync);
    p_sync_channel:=device.fn_keep(p_sync_channel,keep_sync);
    p_period:=device.fn_keep(p_period,keep_rows);
    p_gap_device:=device.fn_keep(p_gap_device,keep_gap);
    p_gap_channel:=device.fn_keep(p_gap_channel,keep_gap);
    p_gap_from:=device.fn_keep(p_gap_from,keep_gap);
    p_gap_to:=device.fn_keep(p_gap_to,keep_gap);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source,p_sync_device,p_sync_created,p_sync_channel,p_period,p_gap_device,p_gap_channel,p_gap_from,p_gap_to,p_close_grace_ms,p_late_debounce_ms,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
END; $$;
CREATE OR REPLACE FUNCTION device.fn_status_push_organization_fenced(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
,p_organization_id text[]) RETURNS TABLE (
    batch_ids VARCHAR(100)[],
    fenced_rows INTEGER,
    fenced_leases UUID[],
    origin_kept BOOLEAN[]
) LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_id,p_organization_id);
    p_row_batch_ids:=device.fn_keep(p_row_batch_ids,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_id:=device.fn_keep(p_id,kept);
    p_field:=device.fn_keep(p_field,kept);
    p_field_group:=device.fn_keep(p_field_group,kept);
    p_value:=device.fn_keep(p_value,kept);
    p_prev_value:=device.fn_keep(p_prev_value,kept);
    RETURN QUERY SELECT result.*,kept FROM device.fn_status_push_batches_fenced(p_writer,p_batch_ids,p_row_batch_ids,p_ts,p_id,p_field,p_field_group,p_value,p_prev_value,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms) result;
END; $$;
CREATE OR REPLACE FUNCTION device.fn_event_log_add_batch_organization_fenced(
    p_entries JSONB,
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
) RETURNS TABLE (
    accepted BIGINT,
    skipped BIGINT,
    fenced_rows INTEGER,
    fenced_leases UUID[]
) LANGUAGE plpgsql AS $$ DECLARE ids int[]; origins text[]; kept boolean[]; filtered jsonb; deleted_rows bigint; BEGIN
    SELECT COALESCE(array_agg(COALESCE((entry.value->>'device_id')::int,owner.id) ORDER BY entry.ord),'{}'::int[]),COALESCE(array_agg(entry.value->>'organization_id' ORDER BY entry.ord),'{}'::text[])
    INTO ids,origins FROM jsonb_array_elements(p_entries) WITH ORDINALITY entry(value,ord)
    LEFT JOIN device.list owner ON owner.external_id=entry.value->>'shelly_id';
    kept:=organization.fn_deletion_origin_keep(ids,origins);
    SELECT COALESCE(jsonb_agg(value ORDER BY ord),'[]'::jsonb) INTO filtered
    FROM jsonb_array_elements(p_entries) WITH ORDINALITY entry(value,ord) WHERE kept[ord];
    SELECT count(*) INTO deleted_rows FROM unnest(ids) AS candidate(id)
    WHERE NOT EXISTS (SELECT 1 FROM device.list owner WHERE owner.id=candidate.id);
    RETURN QUERY SELECT result.accepted,result.skipped+deleted_rows,
        result.fenced_rows+(jsonb_array_length(p_entries)-jsonb_array_length(filtered)-deleted_rows)::integer,
        result.fenced_leases
    FROM device.fn_event_log_add_batch_fenced(filtered,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms) result;
END; $$;
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_dirty_count_organization_fenced(
    p_device INT[],
    p_tag VARCHAR(30)[],
    p_domain VARCHAR(16)[],
    p_phase VARCHAR(1)[],
    p_channel SMALLINT[],
    p_ts BIGINT[],
    p_val REAL[],
    p_source VARCHAR(16)
,p_organization_id text[]) RETURNS BIGINT LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    p_device:=device.fn_keep(p_device,kept);
    p_tag:=device.fn_keep(p_tag,kept);
    p_domain:=device.fn_keep(p_domain,kept);
    p_phase:=device.fn_keep(p_phase,kept);
    p_channel:=device.fn_keep(p_channel,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_val:=device.fn_keep(p_val,kept);
    RETURN device_em.fn_append_stats_dirty_count(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source);
END; $$;
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_reading_push_organization_fenced(
    p_device INT[],
    p_channel SMALLINT[],
    p_meter_id VARCHAR(50)[],
    p_meter_ts DOUBLE PRECISION[],
    p_received_at DOUBLE PRECISION[],
    p_act_wh DOUBLE PRECISION[],
    p_act_ret_wh DOUBLE PRECISION[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
,p_organization_id text[]) RETURNS TABLE (written INT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    p_device:=device.fn_keep(p_device,kept);
    p_channel:=device.fn_keep(p_channel,kept);
    p_meter_id:=device.fn_keep(p_meter_id,kept);
    p_meter_ts:=device.fn_keep(p_meter_ts,kept);
    p_received_at:=device.fn_keep(p_received_at,kept);
    p_act_wh:=device.fn_keep(p_act_wh,kept);
    p_act_ret_wh:=device.fn_keep(p_act_ret_wh,kept);
    RETURN QUERY SELECT * FROM device_em.fn_em_counter_reading_push_fenced(p_device,p_channel,p_meter_id,p_meter_ts,p_received_at,p_act_wh,p_act_ret_wh,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
END; $$;
CREATE OR REPLACE FUNCTION device_em.fn_upsert_lifetime_organization_fenced(
    p_device INT[],
    p_channel SMALLINT[],
    p_tag VARCHAR(30)[],
    p_cumulative NUMERIC[],
    p_ts BIGINT[],
    p_domain VARCHAR(16)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN
,p_organization_id text[]) RETURNS TABLE (resets INT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    p_device:=device.fn_keep(p_device,kept);
    p_channel:=device.fn_keep(p_channel,kept);
    p_tag:=device.fn_keep(p_tag,kept);
    p_cumulative:=device.fn_keep(p_cumulative,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_domain:=device.fn_keep(p_domain,kept);
    RETURN QUERY SELECT * FROM device_em.fn_upsert_lifetime_fenced(p_device,p_channel,p_tag,p_cumulative,p_ts,p_domain,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce);
END; $$;
--------------DOWN
DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT * FROM (VALUES ('backup','backup_units'),('firmware','firmware_units'),('certificate','certificate_pushes'),('credential','credential_pushes')) mapping(kind,units) LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON organization.%I','event_journal_'||scope.units,scope.units);
        EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON organization.%I FOR EACH ROW EXECUTE FUNCTION fm.fn_event_journal_job_trigger(%L,''unit'')','event_journal_'||scope.units,scope.units,scope.kind);
    END LOOP;
END; $$;
DROP FUNCTION IF EXISTS organization.fn_deletion_job_events_allowed(text);

DO $$ DECLARE unit_table text; BEGIN
    FOREACH unit_table IN ARRAY ARRAY['backup_units','firmware_units','certificate_pushes','credential_pushes'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_job_settled ON organization.%I',unit_table);
    END LOOP;
END; $$;
DROP FUNCTION IF EXISTS organization.fn_deletion_job_settled();
DROP FUNCTION IF EXISTS organization.fn_deletion_job_settlement(text,jsonb,jsonb);
DROP FUNCTION IF EXISTS organization.fn_deletion_prepare_jobs(text);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_reading_push_organization_fenced(INT[],SMALLINT[],VARCHAR(50)[],DOUBLE PRECISION[],DOUBLE PRECISION[],DOUBLE PRECISION[],DOUBLE PRECISION[],INT[],TEXT[],BIGINT[],UUID[],BOOLEAN,INTEGER,text[]);
DROP FUNCTION IF EXISTS device_em.fn_upsert_lifetime_organization_fenced(INT[],SMALLINT[],VARCHAR(30)[],NUMERIC[],BIGINT[],VARCHAR(16)[],INT[],TEXT[],BIGINT[],UUID[],BOOLEAN,text[]);

DROP FUNCTION IF EXISTS device_em.fn_append_stats_dirty_count_organization_fenced(INT[],VARCHAR(30)[],VARCHAR(16)[],VARCHAR(1)[],SMALLINT[],BIGINT[],REAL[],VARCHAR(16),text[]);

DROP FUNCTION IF EXISTS device.fn_status_push_organization_fenced(VARCHAR(16),VARCHAR(100)[],VARCHAR(100)[],DOUBLE PRECISION[],INT[],VARCHAR(100)[],VARCHAR(80)[],NUMERIC(28, 8)[],NUMERIC(28, 8)[],INT[],TEXT[],BIGINT[],UUID[],BOOLEAN,INTEGER,text[]);
DROP FUNCTION IF EXISTS device.fn_event_log_add_batch_organization_fenced(JSONB,TEXT[],BIGINT[],UUID[],BOOLEAN,INTEGER);

DROP FUNCTION IF EXISTS device.fn_add_batch_organization_fenced(JSONB,TEXT[],BIGINT[],UUID[],BOOLEAN);
DROP FUNCTION IF EXISTS device_sensor.fn_append_capture_batches_organization_fenced(VARCHAR(100)[],VARCHAR(100)[],INT[],VARCHAR(12)[],VARCHAR(24)[],SMALLINT[],BIGINT[],REAL[],VARCHAR(100)[],INT[],VARCHAR(12)[],VARCHAR(24)[],SMALLINT[],BIGINT[],SMALLINT[],TEXT[],text[],text[]);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v7_organization_fenced(INT[],VARCHAR(30)[],VARCHAR(16)[],VARCHAR(1)[],SMALLINT[],BIGINT[],REAL[],VARCHAR(16),INT[],BIGINT[],INT[],INT[],INT[],INT[],BIGINT[],BIGINT[],INT,INT,INT[],TEXT[],BIGINT[],UUID[],BOOLEAN,INTEGER,text[],text[],text[]);
DROP FUNCTION IF EXISTS organization.fn_deletion_origin_keep(int[],text[]);

DROP FUNCTION IF EXISTS organization.fn_deletion_scope_readiness(text);
DROP FUNCTION IF EXISTS organization.fn_deletion_admission_fence(uuid,text,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_fence_page(uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_pending_count();
DROP FUNCTION IF EXISTS organization.fn_deletion_release(uuid,uuid,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_step_ack(uuid,uuid,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_file_page(uuid,uuid,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_renew(uuid,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_resource_page(uuid,uuid,integer);
DROP FUNCTION IF EXISTS organization.fn_deletion_check_claim(uuid,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_activity_end(uuid,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_activity_begin(text,text,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_writable(text);
DROP TABLE IF EXISTS organization.deletion_activity;
DROP FUNCTION IF EXISTS organization.fn_deletion_restore_replay(text,text,text,boolean);
DROP FUNCTION IF EXISTS organization.fn_deletion_journal_ack(uuid,uuid,uuid,text,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_journal_record(uuid,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_journal_binding(text,text);
DROP TABLE IF EXISTS organization.deletion_journal_binding;
DROP FUNCTION IF EXISTS organization.fn_deletion_refresh_guards();
DROP FUNCTION IF EXISTS organization.fn_deletion_receipt_recover(text,text,text,integer,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_receipt(uuid,text,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_owner_get(text);
DROP FUNCTION IF EXISTS organization.fn_deletion_owner_set(text,text,text,text,boolean);
DROP FUNCTION IF EXISTS organization.fn_deletion_request_list(text,integer,uuid,text);
DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT * FROM organization.deletion_sql_scope LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_fence ON %s',scope.relation_name);
    END LOOP;
END $$;
DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT * FROM organization.deletion_parent_scope LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_fence ON %s',scope.relation_name);
    END LOOP;
END $$;
DROP TRIGGER IF EXISTS organization_deletion_fence ON organization.user_group_memberships;
DROP FUNCTION IF EXISTS organization.fn_deletion_guard();
DROP FUNCTION IF EXISTS organization.fn_deletion_sql_run(uuid,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_delete_batch(uuid,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_claim();
DROP FUNCTION IF EXISTS organization.fn_deletion_request_admit(text,text,text,text,text,text,boolean,text);
DROP FUNCTION IF EXISTS organization.fn_deletion_operation_json(organization.deletion_operation);
DROP TABLE IF EXISTS organization.deletion_execution;
DROP TABLE IF EXISTS organization.deletion_parent_resource;
DROP TABLE IF EXISTS organization.deletion_parent_scope;
DROP TABLE IF EXISTS organization.deletion_sql_scope;
DROP TABLE IF EXISTS organization.deletion_resource;
DROP TABLE IF EXISTS organization.deletion_step;
DROP TABLE IF EXISTS organization.deletion_operation;
DROP TABLE IF EXISTS organization.deletion_owner;
DROP TABLE IF EXISTS organization.deletion_lifecycle;
DROP FUNCTION IF EXISTS organization.fn_deletion_request_cancel(text,text,uuid);
DROP FUNCTION IF EXISTS organization.fn_deletion_request_admit(text,text,text,text);
DROP VIEW IF EXISTS organization.pending_deletion_requests;
DROP FUNCTION IF EXISTS organization.fn_deletion_request_json(organization.deletion_request);
DROP TABLE IF EXISTS organization.deletion_request_event;
DROP TABLE IF EXISTS organization.deletion_request;
