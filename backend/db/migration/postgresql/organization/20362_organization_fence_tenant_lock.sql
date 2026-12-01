--------------UP
-- Writers pinned device ownership with FOR NO KEY UPDATE on every device row of
-- every batch, so concurrent writers of the same devices queued on each other.
-- Ownership is now pinned per tenant: writers hold a shared owner key, a move or
-- purge takes it exclusive first, and the device.list guard refuses one without it.
-- The deletion check runs once per tenant per transaction, not once per row.
CREATE OR REPLACE FUNCTION organization.fn_device_move_lock(p_organization_id text[])
RETURNS void LANGUAGE plpgsql AS $$ DECLARE previous text:=current_setting('lock_timeout'); tenant text; BEGIN
    -- New writers of the tenant queue behind a waiting move, so the wait is bounded.
    IF previous='0' THEN PERFORM set_config('lock_timeout','5s',true); END IF;
    FOR tenant IN SELECT DISTINCT value FROM unnest(p_organization_id) value WHERE value IS NOT NULL ORDER BY value LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('organization-device-owner:'||tenant,0));
    END LOOP;
    PERFORM set_config('lock_timeout',previous,true);
END; $$;

CREATE OR REPLACE FUNCTION organization.fn_device_owner_lock(p_device_id int)
RETURNS text LANGUAGE plpgsql AS $$ DECLARE current_owner text; locked text; BEGIN
    -- Read again under the lock: a move out of a locked tenant waits, so a repeated owner is final.
    LOOP
        SELECT organization_id INTO current_owner FROM device.list WHERE id=p_device_id;
        EXIT WHEN current_owner IS NOT DISTINCT FROM locked;
        PERFORM organization.fn_device_move_lock(ARRAY[current_owner]);
        locked:=current_owner;
    END LOOP;
    RETURN current_owner;
END; $$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_origin_keep(p_device int[],p_organization_id text[])
RETURNS boolean[] LANGUAGE plpgsql AS $$ DECLARE tenant text; allowed text[]:='{}'; checked jsonb; kept boolean[]; BEGIN
    IF cardinality(p_device) IS DISTINCT FROM cardinality(p_organization_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='origin arrays must have equal lengths';
    END IF;
    -- Once per tenant, not per row: the deletion key holds off admission, the owner key holds off moves and purges.
    FOR tenant IN SELECT DISTINCT value FROM unnest(p_organization_id) value WHERE value IS NOT NULL ORDER BY value LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-device-owner:'||tenant,0));
        IF EXISTS(SELECT 1 FROM organization.profile WHERE id=tenant)
            AND NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
            allowed:=allowed||tenant;
        END IF;
    END LOOP;
    checked:=COALESCE(NULLIF(current_setting('fm.deletion_fence_checked',true),''),'[]')::jsonb;
    IF NOT checked ?& allowed THEN
        PERFORM set_config('fm.deletion_fence_checked',(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements_text(checked||to_jsonb(allowed)) value)::text,true);
    END IF;
    SELECT COALESCE(array_agg(owner.id IS NOT NULL ORDER BY origin.ord),'{}'::boolean[])
    INTO kept FROM unnest(p_device,p_organization_id) WITH ORDINALITY origin(device,organization_id,ord)
    LEFT JOIN device.list owner ON owner.id=origin.device AND owner.organization_id=origin.organization_id
        AND origin.organization_id=ANY(allowed);
    RETURN kept;
END; $$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    tenant text;
    previous_tenant text;
    cleanup boolean;
    settlement jsonb;
    parent_scope organization.deletion_parent_scope;
    checked jsonb:=COALESCE(NULLIF(current_setting('fm.deletion_fence_checked',true),''),'[]')::jsonb;
    leaving text;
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
        -- An insert has no old row to resolve.
        IF TG_OP<>'INSERT' THEN
            SELECT organization_id INTO previous_tenant FROM device.list
            WHERE id=(to_jsonb(OLD)->>TG_ARGV[0])::integer;
            IF previous_tenant IS NULL THEN
                SELECT operation.organization_id INTO previous_tenant FROM organization.deletion_resource resource
                JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
                WHERE resource.device_id=(to_jsonb(OLD)->>TG_ARGV[0])::integer;
            END IF;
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
    IF TG_TABLE_SCHEMA='device' AND TG_TABLE_NAME='list' AND TG_OP<>'INSERT' THEN
        IF TG_OP='DELETE' THEN
            leaving:=OLD.organization_id;
        ELSIF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
            leaving:=OLD.organization_id;
        END IF;
        -- Writers hold the owner key shared until commit; try only, since this row is already locked.
        IF leaving IS NOT NULL AND NOT pg_try_advisory_xact_lock(hashtextextended('organization-device-owner:' || leaving,0)) THEN
            RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='organization device owner contention';
        END IF;
    END IF;
    FOR tenant IN SELECT DISTINCT value FROM unnest(ARRAY[tenant,previous_tenant]) value WHERE value IS NOT NULL ORDER BY value LOOP
        -- Checked earlier in this transaction, and its shared lock is still held.
        CONTINUE WHEN checked ? tenant;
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
        ELSE
            checked:=checked||to_jsonb(tenant);
            PERFORM set_config('fm.deletion_fence_checked',checked::text,true);
        END IF;
    END LOOP;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_deletion_fence_checked_reset() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    PERFORM set_config('fm.deletion_fence_checked','',true);
    RETURN NULL;
END; $$;
DROP TRIGGER IF EXISTS deletion_fence_checked_reset ON organization.deletion_lifecycle;
-- A transaction that fences a tenant itself must not reuse its earlier check.
CREATE TRIGGER deletion_fence_checked_reset AFTER INSERT ON organization.deletion_lifecycle
FOR EACH STATEMENT EXECUTE FUNCTION organization.fn_deletion_fence_checked_reset();

CREATE OR REPLACE FUNCTION device.fn_full_delete(p_id INT)
RETURNS void
AS
$$
DECLARE
    v_scoped_rule_ids INT[];
    v_organization_id VARCHAR;
    v_external_id VARCHAR;
BEGIN
    -- Let the alert-instance trigger accept the detach below. Transaction-local.
    PERFORM set_config('fm.deleting_device_id', p_id::TEXT, true);

    -- Before any row lock: writers of the tenant hold its owner key shared.
    v_organization_id := organization.fn_device_owner_lock(p_id);
    SELECT d.external_id INTO v_external_id
      FROM device.list d
     WHERE d.id = p_id;

    -- Fence the identity so a queued snapshot save cannot re-create the row.
    IF v_external_id IS NOT NULL THEN
        INSERT INTO device.deleted_external_identity (external_id)
        VALUES (v_external_id)
        ON CONFLICT (external_id) DO UPDATE SET deleted_at = now();
    END IF;

    -- Rules scoped directly to this device, captured before we unscope it, so
    -- the fail-closed check only touches rules this delete actually emptied.
    SELECT array_agg(DISTINCT rule_id) INTO v_scoped_rule_ids
      FROM (
          SELECT rule_id FROM notifications.alert_rule_device_scope
           WHERE device_id = p_id
          UNION
          SELECT rule_id FROM notifications.alert_rule_entity_scope
           WHERE device_id = p_id
      ) scoped;

    -- A deleted device is never evaluated again, so its open alerts close here.
    IF v_organization_id IS NOT NULL THEN
        PERFORM notifications.fn_alert_resolve_open_instances(
            v_organization_id, NULL::INTEGER, p_id, 'device_deleted',
            NULL, NULL
        );
    END IF;

    -- Keep alert history, drop the live link. title/message/source_subject_id
    -- already hold a readable snapshot of the device.
    UPDATE notifications.alert_instances
       SET source_device_id = NULL
     WHERE source_device_id = p_id;

    -- Remove the device from every rule and template scope. These join rows are
    -- the source of truth the evaluator reads, so deleting them unscopes it.
    DELETE FROM notifications.alert_rule_device_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_entity_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_template_device_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_template_entity_scope WHERE device_id = p_id;

    -- Fail closed: an empty scope matches every device, so a rule this delete
    -- just emptied would alarm on the whole fleet. Disable it instead.
    IF v_scoped_rule_ids IS NOT NULL THEN
        UPDATE notifications.alert_rules r
           SET enabled = false
         WHERE r.id = ANY(v_scoped_rule_ids)
           AND r.enabled
           AND NOT EXISTS (
               SELECT 1 FROM notifications.alert_rule_device_scope s
                WHERE s.rule_id = r.id)
           AND NOT EXISTS (
               SELECT 1 FROM notifications.alert_rule_entity_scope s
                WHERE s.rule_id = r.id)
           AND COALESCE(jsonb_array_length(r.scope->'groupIds'), 0) = 0
           AND COALESCE(jsonb_array_length(r.scope->'locationIds'), 0) = 0
           AND COALESCE(jsonb_array_length(r.scope->'tagIds'), 0) = 0;
    END IF;

    -- Unlink this device as a source; virtuals keep their other sources.
    PERFORM device.fn_unlink_virtual_sources(p_id);

    -- virtual_metadata (a promoted child's host link) stays RESTRICT: the app
    -- demotes hosted children before delete, so this only trips on a failed
    -- demote, where blocking with a clear 409 is the safe outcome.
    DELETE FROM device.status WHERE id = p_id;
    DELETE FROM device.list WHERE id = p_id;
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device.fn_replace_hardware(
    p_organization_id VARCHAR,
    p_old_external_id VARCHAR,
    p_new_external_id VARCHAR,
    p_confirmed_by VARCHAR,
    p_compatibility VARCHAR,
    p_mapping JSONB,
    p_requirements_fingerprint TEXT,
    p_binding_mapping JSONB,
    p_candidate_fingerprint TEXT
)
RETURNS TABLE (
    device_id INT,
    old_external_id VARCHAR,
    new_external_id VARCHAR,
    audit_id BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_old_device_id INTEGER;
    v_new_device_id INTEGER;
    v_current_fingerprint TEXT;
    v_post_remap_fingerprint TEXT;
    v_current_candidate_fingerprint TEXT;
    v_effective_at TIMESTAMPTZ;
    v_map JSONB;
    v_old_binding device.virtual_device_binding%ROWTYPE;
    v_new_binding_id UUID;
    v_result RECORD;
BEGIN
    IF jsonb_typeof(COALESCE(p_binding_mapping, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION 'binding mapping must be an array';
    END IF;

    -- Before the table and row locks: the swap purges the new device row.
    PERFORM organization.fn_device_move_lock(ARRAY[p_organization_id]::text[]);

    LOCK TABLE device.list IN SHARE ROW EXCLUSIVE MODE;

    SELECT id INTO v_old_device_id
      FROM device.list
     WHERE external_id = p_old_external_id
       AND organization_id = p_organization_id
     FOR UPDATE;
    IF v_old_device_id IS NULL THEN
        RAISE EXCEPTION 'old device % not found in organization %',
            p_old_external_id, p_organization_id;
    END IF;

    SELECT id INTO v_new_device_id
      FROM device.list
     WHERE external_id = p_new_external_id
       AND organization_id = p_organization_id
     FOR UPDATE;
    IF v_new_device_id IS NULL THEN
        RAISE EXCEPTION 'new device % not found in organization %',
            p_new_external_id, p_organization_id;
    END IF;

    -- Measurement-point history participates in candidate compatibility.
    -- Prevent a new or changed point from appearing between this check and
    -- the identity swap; device.list rows are already locked above.
    LOCK TABLE device_em.energy_15min IN SHARE MODE;
    SELECT device.fn_hardware_candidate_fingerprint(v_new_device_id)
      INTO v_current_candidate_fingerprint;
    IF v_current_candidate_fingerprint IS DISTINCT FROM p_candidate_fingerprint THEN
        RAISE EXCEPTION 'hardware replacement candidate changed; check again';
    END IF;

    PERFORM pg_advisory_xact_lock(73002, v_old_device_id);
    SELECT device.fn_hardware_requirements_fingerprint(v_old_device_id)
      INTO v_current_fingerprint;
    IF v_current_fingerprint IS DISTINCT FROM p_requirements_fingerprint THEN
        RAISE EXCEPTION 'hardware replacement requirements changed; check again';
    END IF;

    -- Lock and validate every generation before choosing the common boundary.
    -- The second pass performs the writes, so all retired/new generations use
    -- exactly one timestamp and no partial remap can move the boundary.
    FOR v_map IN
        SELECT value FROM jsonb_array_elements(
            COALESCE(p_binding_mapping, '[]'::jsonb)
        )
        ORDER BY value ->> 'bindingId'
    LOOP
        SELECT * INTO v_old_binding
          FROM device.virtual_device_binding
         WHERE id = (v_map ->> 'bindingId')::UUID
           AND organization_id = p_organization_id
           AND source_device_list_id = v_old_device_id
           AND source_component_key = v_map ->> 'fromComponentKey'
           AND effective_to IS NULL
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'active custom binding % changed; check again',
                v_map ->> 'bindingId';
        END IF;

    END LOOP;

    v_effective_at := clock_timestamp();

    FOR v_map IN
        SELECT value FROM jsonb_array_elements(
            COALESCE(p_binding_mapping, '[]'::jsonb)
        )
        ORDER BY value ->> 'bindingId'
    LOOP
        SELECT * INTO v_old_binding
          FROM device.virtual_device_binding
         WHERE id = (v_map ->> 'bindingId')::UUID
           AND organization_id = p_organization_id
           AND source_device_list_id = v_old_device_id
           AND source_component_key = v_map ->> 'fromComponentKey'
           AND effective_to IS NULL;

        UPDATE device.virtual_device_binding
           SET effective_to = v_effective_at,
               retired_by = p_confirmed_by,
               retired_reason = 'hardware replacement component remap'
         WHERE id = v_old_binding.id;

        v_new_binding_id := gen_random_uuid();
        INSERT INTO device.virtual_device_binding (
            id, virtual_device_list_id, organization_id, role_key,
            source_device_list_id, source_component_key,
            source_dynamic_category, mode, transform_json,
            effective_from, created_by, value_type, writable, required,
            unit, source_snapshot_json, role_metadata_json, visual_json
        ) VALUES (
            v_new_binding_id,
            v_old_binding.virtual_device_list_id,
            v_old_binding.organization_id,
            v_old_binding.role_key,
            v_old_binding.source_device_list_id,
            v_map ->> 'toComponentKey',
            v_old_binding.source_dynamic_category,
            v_old_binding.mode,
            v_old_binding.transform_json,
            v_effective_at,
            p_confirmed_by,
            v_old_binding.value_type,
            v_old_binding.writable,
            v_old_binding.required,
            v_old_binding.unit,
            COALESCE(v_map -> 'sourceSnapshot', v_old_binding.source_snapshot_json),
            v_old_binding.role_metadata_json,
            v_old_binding.visual_json
        );

        INSERT INTO device.virtual_device_binding_event (
            id, binding_id, virtual_device_list_id, event_type,
            old_source_json, new_source_json, actor_id, reason
        ) VALUES (
            gen_random_uuid(), v_new_binding_id,
            v_old_binding.virtual_device_list_id, 'replace',
            jsonb_build_object(
                'deviceExternalId', p_old_external_id,
                'componentKey', v_old_binding.source_component_key
            ),
            jsonb_build_object(
                'deviceExternalId', p_new_external_id,
                'componentKey', v_map ->> 'toComponentKey'
            ),
            p_confirmed_by, 'hardware replacement component remap'
        );

        UPDATE device.virtual_device
           SET revision = revision + 1,
               updated_at = clock_timestamp()
         WHERE device_list_id = v_old_binding.virtual_device_list_id
           AND organization_id = p_organization_id;
    END LOOP;

    -- The delegated function rechecks under the same transaction lock. Its
    -- expected fingerprint is the post-generation value, so both checks fail
    -- closed if requirements change before or during this transaction.
    SELECT device.fn_hardware_requirements_fingerprint(v_old_device_id)
      INTO v_post_remap_fingerprint;
    SELECT * INTO v_result
      FROM device.fn_replace_hardware(
          p_organization_id,
          p_old_external_id,
          p_new_external_id,
          p_confirmed_by,
          p_compatibility,
          COALESCE(p_mapping, '[]'::jsonb),
          v_post_remap_fingerprint
      );

    UPDATE device.hardware_replacement_audit
       SET binding_mapping = COALESCE(p_binding_mapping, '[]'::jsonb)
     WHERE id = v_result.audit_id;

    RETURN QUERY SELECT
        v_result.device_id::INT,
        v_result.old_external_id::VARCHAR,
        v_result.new_external_id::VARCHAR,
        v_result.audit_id::BIGINT;
END;
$$;

--------------DOWN
DROP TRIGGER IF EXISTS deletion_fence_checked_reset ON organization.deletion_lifecycle;
DROP FUNCTION IF EXISTS organization.fn_deletion_fence_checked_reset();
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

CREATE OR REPLACE FUNCTION device.fn_full_delete(p_id INT)
RETURNS void
AS
$$
DECLARE
    v_scoped_rule_ids INT[];
    v_organization_id VARCHAR;
    v_external_id VARCHAR;
BEGIN
    -- Let the alert-instance trigger accept the detach below. Transaction-local.
    PERFORM set_config('fm.deleting_device_id', p_id::TEXT, true);

    SELECT d.organization_id, d.external_id
      INTO v_organization_id, v_external_id
      FROM device.list d
     WHERE d.id = p_id;

    -- Fence the identity so a queued snapshot save cannot re-create the row.
    IF v_external_id IS NOT NULL THEN
        INSERT INTO device.deleted_external_identity (external_id)
        VALUES (v_external_id)
        ON CONFLICT (external_id) DO UPDATE SET deleted_at = now();
    END IF;

    -- Rules scoped directly to this device, captured before we unscope it, so
    -- the fail-closed check only touches rules this delete actually emptied.
    SELECT array_agg(DISTINCT rule_id) INTO v_scoped_rule_ids
      FROM (
          SELECT rule_id FROM notifications.alert_rule_device_scope
           WHERE device_id = p_id
          UNION
          SELECT rule_id FROM notifications.alert_rule_entity_scope
           WHERE device_id = p_id
      ) scoped;

    -- A deleted device is never evaluated again, so its open alerts close here.
    IF v_organization_id IS NOT NULL THEN
        PERFORM notifications.fn_alert_resolve_open_instances(
            v_organization_id, NULL::INTEGER, p_id, 'device_deleted',
            NULL, NULL
        );
    END IF;

    -- Keep alert history, drop the live link. title/message/source_subject_id
    -- already hold a readable snapshot of the device.
    UPDATE notifications.alert_instances
       SET source_device_id = NULL
     WHERE source_device_id = p_id;

    -- Remove the device from every rule and template scope. These join rows are
    -- the source of truth the evaluator reads, so deleting them unscopes it.
    DELETE FROM notifications.alert_rule_device_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_entity_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_template_device_scope WHERE device_id = p_id;
    DELETE FROM notifications.alert_rule_template_entity_scope WHERE device_id = p_id;

    -- Fail closed: an empty scope matches every device, so a rule this delete
    -- just emptied would alarm on the whole fleet. Disable it instead.
    IF v_scoped_rule_ids IS NOT NULL THEN
        UPDATE notifications.alert_rules r
           SET enabled = false
         WHERE r.id = ANY(v_scoped_rule_ids)
           AND r.enabled
           AND NOT EXISTS (
               SELECT 1 FROM notifications.alert_rule_device_scope s
                WHERE s.rule_id = r.id)
           AND NOT EXISTS (
               SELECT 1 FROM notifications.alert_rule_entity_scope s
                WHERE s.rule_id = r.id)
           AND COALESCE(jsonb_array_length(r.scope->'groupIds'), 0) = 0
           AND COALESCE(jsonb_array_length(r.scope->'locationIds'), 0) = 0
           AND COALESCE(jsonb_array_length(r.scope->'tagIds'), 0) = 0;
    END IF;

    -- Unlink this device as a source; virtuals keep their other sources.
    PERFORM device.fn_unlink_virtual_sources(p_id);

    -- virtual_metadata (a promoted child's host link) stays RESTRICT: the app
    -- demotes hosted children before delete, so this only trips on a failed
    -- demote, where blocking with a clear 409 is the safe outcome.
    DELETE FROM device.status WHERE id = p_id;
    DELETE FROM device.list WHERE id = p_id;
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device.fn_replace_hardware(
    p_organization_id VARCHAR,
    p_old_external_id VARCHAR,
    p_new_external_id VARCHAR,
    p_confirmed_by VARCHAR,
    p_compatibility VARCHAR,
    p_mapping JSONB,
    p_requirements_fingerprint TEXT,
    p_binding_mapping JSONB,
    p_candidate_fingerprint TEXT
)
RETURNS TABLE (
    device_id INT,
    old_external_id VARCHAR,
    new_external_id VARCHAR,
    audit_id BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_old_device_id INTEGER;
    v_new_device_id INTEGER;
    v_current_fingerprint TEXT;
    v_post_remap_fingerprint TEXT;
    v_current_candidate_fingerprint TEXT;
    v_effective_at TIMESTAMPTZ;
    v_map JSONB;
    v_old_binding device.virtual_device_binding%ROWTYPE;
    v_new_binding_id UUID;
    v_result RECORD;
BEGIN
    IF jsonb_typeof(COALESCE(p_binding_mapping, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION 'binding mapping must be an array';
    END IF;

    LOCK TABLE device.list IN SHARE ROW EXCLUSIVE MODE;

    SELECT id INTO v_old_device_id
      FROM device.list
     WHERE external_id = p_old_external_id
       AND organization_id = p_organization_id
     FOR UPDATE;
    IF v_old_device_id IS NULL THEN
        RAISE EXCEPTION 'old device % not found in organization %',
            p_old_external_id, p_organization_id;
    END IF;

    SELECT id INTO v_new_device_id
      FROM device.list
     WHERE external_id = p_new_external_id
       AND organization_id = p_organization_id
     FOR UPDATE;
    IF v_new_device_id IS NULL THEN
        RAISE EXCEPTION 'new device % not found in organization %',
            p_new_external_id, p_organization_id;
    END IF;

    -- Measurement-point history participates in candidate compatibility.
    -- Prevent a new or changed point from appearing between this check and
    -- the identity swap; device.list rows are already locked above.
    LOCK TABLE device_em.energy_15min IN SHARE MODE;
    SELECT device.fn_hardware_candidate_fingerprint(v_new_device_id)
      INTO v_current_candidate_fingerprint;
    IF v_current_candidate_fingerprint IS DISTINCT FROM p_candidate_fingerprint THEN
        RAISE EXCEPTION 'hardware replacement candidate changed; check again';
    END IF;

    PERFORM pg_advisory_xact_lock(73002, v_old_device_id);
    SELECT device.fn_hardware_requirements_fingerprint(v_old_device_id)
      INTO v_current_fingerprint;
    IF v_current_fingerprint IS DISTINCT FROM p_requirements_fingerprint THEN
        RAISE EXCEPTION 'hardware replacement requirements changed; check again';
    END IF;

    -- Lock and validate every generation before choosing the common boundary.
    -- The second pass performs the writes, so all retired/new generations use
    -- exactly one timestamp and no partial remap can move the boundary.
    FOR v_map IN
        SELECT value FROM jsonb_array_elements(
            COALESCE(p_binding_mapping, '[]'::jsonb)
        )
        ORDER BY value ->> 'bindingId'
    LOOP
        SELECT * INTO v_old_binding
          FROM device.virtual_device_binding
         WHERE id = (v_map ->> 'bindingId')::UUID
           AND organization_id = p_organization_id
           AND source_device_list_id = v_old_device_id
           AND source_component_key = v_map ->> 'fromComponentKey'
           AND effective_to IS NULL
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'active custom binding % changed; check again',
                v_map ->> 'bindingId';
        END IF;

    END LOOP;

    v_effective_at := clock_timestamp();

    FOR v_map IN
        SELECT value FROM jsonb_array_elements(
            COALESCE(p_binding_mapping, '[]'::jsonb)
        )
        ORDER BY value ->> 'bindingId'
    LOOP
        SELECT * INTO v_old_binding
          FROM device.virtual_device_binding
         WHERE id = (v_map ->> 'bindingId')::UUID
           AND organization_id = p_organization_id
           AND source_device_list_id = v_old_device_id
           AND source_component_key = v_map ->> 'fromComponentKey'
           AND effective_to IS NULL;

        UPDATE device.virtual_device_binding
           SET effective_to = v_effective_at,
               retired_by = p_confirmed_by,
               retired_reason = 'hardware replacement component remap'
         WHERE id = v_old_binding.id;

        v_new_binding_id := gen_random_uuid();
        INSERT INTO device.virtual_device_binding (
            id, virtual_device_list_id, organization_id, role_key,
            source_device_list_id, source_component_key,
            source_dynamic_category, mode, transform_json,
            effective_from, created_by, value_type, writable, required,
            unit, source_snapshot_json, role_metadata_json, visual_json
        ) VALUES (
            v_new_binding_id,
            v_old_binding.virtual_device_list_id,
            v_old_binding.organization_id,
            v_old_binding.role_key,
            v_old_binding.source_device_list_id,
            v_map ->> 'toComponentKey',
            v_old_binding.source_dynamic_category,
            v_old_binding.mode,
            v_old_binding.transform_json,
            v_effective_at,
            p_confirmed_by,
            v_old_binding.value_type,
            v_old_binding.writable,
            v_old_binding.required,
            v_old_binding.unit,
            COALESCE(v_map -> 'sourceSnapshot', v_old_binding.source_snapshot_json),
            v_old_binding.role_metadata_json,
            v_old_binding.visual_json
        );

        INSERT INTO device.virtual_device_binding_event (
            id, binding_id, virtual_device_list_id, event_type,
            old_source_json, new_source_json, actor_id, reason
        ) VALUES (
            gen_random_uuid(), v_new_binding_id,
            v_old_binding.virtual_device_list_id, 'replace',
            jsonb_build_object(
                'deviceExternalId', p_old_external_id,
                'componentKey', v_old_binding.source_component_key
            ),
            jsonb_build_object(
                'deviceExternalId', p_new_external_id,
                'componentKey', v_map ->> 'toComponentKey'
            ),
            p_confirmed_by, 'hardware replacement component remap'
        );

        UPDATE device.virtual_device
           SET revision = revision + 1,
               updated_at = clock_timestamp()
         WHERE device_list_id = v_old_binding.virtual_device_list_id
           AND organization_id = p_organization_id;
    END LOOP;

    -- The delegated function rechecks under the same transaction lock. Its
    -- expected fingerprint is the post-generation value, so both checks fail
    -- closed if requirements change before or during this transaction.
    SELECT device.fn_hardware_requirements_fingerprint(v_old_device_id)
      INTO v_post_remap_fingerprint;
    SELECT * INTO v_result
      FROM device.fn_replace_hardware(
          p_organization_id,
          p_old_external_id,
          p_new_external_id,
          p_confirmed_by,
          p_compatibility,
          COALESCE(p_mapping, '[]'::jsonb),
          v_post_remap_fingerprint
      );

    UPDATE device.hardware_replacement_audit
       SET binding_mapping = COALESCE(p_binding_mapping, '[]'::jsonb)
     WHERE id = v_result.audit_id;

    RETURN QUERY SELECT
        v_result.device_id::INT,
        v_result.old_external_id::VARCHAR,
        v_result.new_external_id::VARCHAR,
        v_result.audit_id::BIGINT;
END;
$$;

DROP FUNCTION IF EXISTS organization.fn_device_owner_lock(int);
DROP FUNCTION IF EXISTS organization.fn_device_move_lock(text[]);
