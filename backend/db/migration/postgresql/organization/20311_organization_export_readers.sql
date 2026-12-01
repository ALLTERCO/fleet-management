--------------UP
CREATE OR REPLACE FUNCTION organization.fn_export_assert_scope(p_org VARCHAR)
RETURNS VOID LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM organization.profile WHERE id = p_org) THEN
        RAISE EXCEPTION 'organization_export_missing_organization';
    END IF;
    IF EXISTS (
        SELECT 1 FROM organization.locations child
        JOIN organization.locations parent ON parent.id = child.parent_location_id
        WHERE child.organization_id = p_org AND parent.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.groups child
        JOIN organization.groups parent ON parent.id = child.parent_group_id
        WHERE child.organization_id = p_org AND parent.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.user_groups child
        JOIN organization.user_groups parent ON parent.id = child.parent_group_id
        WHERE child.tenant_id = p_org AND parent.tenant_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.group_members membership
        JOIN organization.groups parent ON parent.id = membership.group_id
        WHERE membership.organization_id = p_org AND parent.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.tag_assignments assignment
        JOIN organization.tags parent ON parent.id = assignment.tag_id
        WHERE assignment.organization_id = p_org AND parent.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.location_assignments assignment
        JOIN organization.locations parent ON parent.id = assignment.location_id
        WHERE assignment.organization_id = p_org AND parent.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.groups subject
        JOIN organization.kind kind ON kind.id = subject.kind
        WHERE subject.organization_id = p_org AND kind.organization_id IS NOT NULL
          AND kind.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM device.list subject
        JOIN organization.kind kind ON kind.id = subject.catalog_kind
        WHERE subject.organization_id = p_org AND kind.organization_id IS NOT NULL
          AND kind.organization_id <> p_org
    ) OR EXISTS (
        SELECT 1 FROM organization.assignments assignment
        JOIN organization.personas persona ON persona.id = assignment.persona_id
        WHERE assignment.tenant_id = p_org AND (
            (persona.tenant_id IS NOT NULL AND persona.tenant_id <> p_org)
            OR (persona.tenant_id IS NULL AND NOT persona.is_system_managed)
        )
    ) OR EXISTS (
        SELECT 1 FROM organization.assignments assignment
        LEFT JOIN organization.user_groups subject
          ON subject.id::TEXT = assignment.subject_id AND subject.tenant_id = p_org
        WHERE assignment.tenant_id = p_org AND assignment.subject_type = 'user_group'
          AND subject.id IS NULL
    ) OR EXISTS (
        SELECT 1 FROM device.list device
        JOIN device.visual_asset asset ON asset.id = device.image_asset_id
        WHERE device.organization_id = p_org AND asset.organization_id <> p_org
    ) THEN
        RAISE EXCEPTION 'organization_export_invalid_tenant_relation';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_open_reader(p_org VARCHAR, p_dataset TEXT, p_actor TEXT DEFAULT NULL)
RETURNS REFCURSOR LANGUAGE plpgsql AS $$
DECLARE export_cursor REFCURSOR := 'organization_export_rows';
BEGIN
    CASE p_dataset
    WHEN 'device-events' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT ts, received_ts, device_id, shelly_id, organization_id, component, field, prev, next, kind, source
            FROM device.event_log WHERE organization_id = p_org ORDER BY ts, received_ts, device_id NULLS FIRST, shelly_id, component, field
        ) projected;
    WHEN 'logical-meter-meaning-reviews' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id::TEXT, organization_id, meter_id::TEXT, expected_revision::TEXT, effective_from,
                   proposed_role, proposed_kind_id, source_reference, current_meaning, impact_snapshot,
                   eligible, ineligibility_reasons, status, requested_by, requested_at,
                   applied_revision::TEXT, applied_by, applied_at
            FROM fm.logical_meter_meaning_review WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'credential-reveal-audit' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id::TEXT, tenant_id, actor_id, device_id, logical_device_id, revealed_at, justification
            FROM organization.credential_reveal_audit WHERE tenant_id = p_org ORDER BY id
        ) projected;
    WHEN 'lifecycle-requests' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, kind, scope_version, state, requested_by, requested_at, cancelled_by, cancelled_at
            FROM organization.deletion_request WHERE organization_id = p_org ORDER BY requested_at, id
        ) projected;
    WHEN 'lifecycle-request-events' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, request_id, actor_id, action, occurred_at
            FROM organization.deletion_request_event WHERE organization_id = p_org ORDER BY occurred_at, id
        ) projected;
    WHEN 'organization' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, name, display_name, timezone_default, locale_default,
                   currency_default, unit_system_default, country_code,
                   brand_initials, brand_color, metadata, created_at, updated_at
            FROM organization.profile WHERE id = p_org
        ) projected;
    WHEN 'locations' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, name, kind, parent_location_id, sort_order,
                   timezone, address, location_code, geo, country_code, region_code,
                   currency, regulatory_zone, site_type, building_type, room_type,
                   operational_tier, access_procedure, energy_certification,
                   floor_number, floor_count, gross_floor_area::TEXT, year_built,
                   capacity, room_number, compliance_tags, operating_hours,
                   primary_contact, emergency_contact, environmental_setpoint,
                   custom_fields, metadata, created_at, updated_at
            FROM organization.locations WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'groups' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, name, description, parent_group_id,
                   group_type, membership_mode, kind, is_legacy, revision::TEXT,
                   image_asset_id, metadata, visual_json, created_at, updated_at
            FROM organization.groups WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'tags' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, key, name, description, color, icon, metadata, image_asset_id,
                   created_at, updated_at
            FROM organization.tags WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'group-memberships' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT membership.organization_id, membership.group_id,
                   membership.subject_type, membership.subject_id,
                   membership.device_id, membership.entity_suffix, membership.created_at
            FROM organization.group_members membership
            JOIN organization.groups parent ON parent.id = membership.group_id
              AND parent.organization_id = p_org
            WHERE membership.organization_id = p_org
            ORDER BY membership.group_id, membership.subject_type,
                     membership.subject_id NULLS FIRST, membership.device_id NULLS FIRST,
                     membership.entity_suffix NULLS FIRST
        ) projected;
    WHEN 'tag-assignments' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT assignment.organization_id, assignment.tag_id,
                   assignment.subject_type, assignment.subject_id,
                   assignment.device_id, assignment.entity_suffix, assignment.created_at
            FROM organization.tag_assignments assignment
            JOIN organization.tags parent ON parent.id = assignment.tag_id
              AND parent.organization_id = p_org
            WHERE assignment.organization_id = p_org
            ORDER BY assignment.tag_id, assignment.subject_type,
                     assignment.subject_id NULLS FIRST, assignment.device_id NULLS FIRST,
                     assignment.entity_suffix NULLS FIRST
        ) projected;
    WHEN 'location-assignments' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT assignment.organization_id, assignment.location_id,
                   assignment.subject_type, assignment.subject_id,
                   assignment.device_id, assignment.entity_suffix,
                   assignment.selected_entity_keys, assignment.created_at, assignment.updated_at
            FROM organization.location_assignments assignment
            JOIN organization.locations parent ON parent.id = assignment.location_id
              AND parent.organization_id = p_org
            WHERE assignment.organization_id = p_org
            ORDER BY assignment.location_id, assignment.subject_type,
                     assignment.subject_id NULLS FIRST, assignment.device_id NULLS FIRST,
                     assignment.entity_suffix NULLS FIRST
        ) projected;
    WHEN 'kind-definitions' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT kind.id, kind.organization_id, kind.slug, kind.display_name,
                   kind.description, kind.category, kind.icon, kind.applies_to,
                   kind.metadata_schema, kind.metrics, kind.sort_order, kind.created_at, kind.updated_at
            FROM organization.kind kind
            WHERE kind.organization_id = p_org OR (kind.organization_id IS NULL AND (
                EXISTS (SELECT 1 FROM organization.groups subject
                        WHERE subject.organization_id = p_org AND subject.kind = kind.id)
                OR EXISTS (SELECT 1 FROM device.list subject
                           WHERE subject.organization_id = p_org AND subject.catalog_kind = kind.id)
            )) ORDER BY kind.id
        ) projected;
    WHEN 'personas' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT persona.id, persona.tenant_id, persona.key, persona.name,
                   persona.description, persona.is_system_managed, persona.statements,
                   persona.version, persona.created_at, persona.updated_at
            FROM organization.personas persona
            WHERE persona.tenant_id = p_org OR (
                persona.tenant_id IS NULL AND persona.is_system_managed AND EXISTS (
                    SELECT 1 FROM organization.assignments assignment
                    WHERE assignment.tenant_id = p_org AND assignment.persona_id = persona.id
                )
            ) ORDER BY persona.id
        ) projected;
    WHEN 'user-groups' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, tenant_id, name, description, parent_group_id, created_at
            FROM organization.user_groups WHERE tenant_id = p_org ORDER BY id
        ) projected;
    WHEN 'user-group-memberships' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT membership.group_id, membership.user_id, membership.added_at,
                   membership.added_by
            FROM organization.user_group_memberships membership
            JOIN organization.user_groups parent ON parent.id = membership.group_id
            WHERE parent.tenant_id = p_org ORDER BY membership.group_id, membership.user_id
        ) projected;
    WHEN 'assignments' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT assignment.id, assignment.tenant_id, assignment.subject_type,
                   assignment.subject_id, assignment.persona_id, assignment.scope,
                   assignment.created_at, assignment.created_by, assignment.reason,
                   assignment.comment, assignment.expires_at
            FROM organization.assignments assignment
            JOIN organization.personas persona ON persona.id = assignment.persona_id
            WHERE assignment.tenant_id = p_org
              AND (persona.tenant_id = p_org OR (persona.tenant_id IS NULL AND persona.is_system_managed))
            ORDER BY assignment.id
        ) projected;
    WHEN 'assignment-device-scope' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT scope.assignment_id, scope.tenant_id, scope.device_id
            FROM organization.assignment_device_scope scope
            JOIN organization.assignments parent ON parent.id = scope.assignment_id AND parent.tenant_id = p_org
            JOIN device.list device ON device.id = scope.device_id AND device.organization_id = p_org
            WHERE scope.tenant_id = p_org ORDER BY scope.assignment_id, scope.device_id
        ) projected;
    WHEN 'device-identities' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, external_id, kind, catalog_kind,
                   control_access, image_asset_id, cost_center, visual_json, deleted_at,
                   security_model, transport, risk_level, last_seen, access_changed_at, credential_proven_at,
                   created, updated
            FROM device.list WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'floor-plan-assets' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT 'floorplan-' || id::TEXT AS id, id AS location_id,
                   metadata#>>'{viz,floorPlan,url}' AS source_url,
                   'files/floorplan-' || id::TEXT AS file,
                   metadata#>>'{viz,floorPlan,sha256}' AS sha256,
                   metadata#>>'{viz,floorPlan,sizeBytes}' AS size_bytes,
                   metadata#>>'{viz,floorPlan,contentType}' AS content_type
            FROM organization.locations WHERE organization_id = p_org
              AND metadata#>'{viz,floorPlan}' IS NOT NULL ORDER BY id
        ) projected;
    WHEN 'device-public-configuration' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id AS device_id, organization_id,
                   jdoc->'capabilities' AS capabilities, jdoc->'methods' AS methods,
                   jdoc->'entities' AS entities, jdoc->'source' AS source,
                   jdoc->'info' AS info, jdoc->'derivedProfile' AS derived_profile,
                   jdoc->'status' AS status,
                   COALESCE(jdoc->'settings', '{}'::JSONB) AS settings
            FROM device.list WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'virtual-device-profiles' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, key, name, version, roles_json, metadata,
                   created_at, updated_at, deleted_at
            FROM device.virtual_device_profile WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'virtual-devices' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT virtual.device_list_id, virtual.organization_id, virtual.kind,
                   virtual.name, virtual.type_key, virtual.category_key, virtual.profile_id,
                   virtual.image_asset_id, virtual.location_id, virtual.visual_json,
                   virtual.metadata, virtual.enabled, virtual.revision::TEXT, virtual.created_at,
                   virtual.updated_at, virtual.deleted_at
            FROM device.virtual_device virtual
            JOIN device.list parent ON parent.id = virtual.device_list_id AND parent.organization_id = p_org
            WHERE virtual.organization_id = p_org ORDER BY virtual.device_list_id
        ) projected;
    WHEN 'virtual-bindings' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT binding.id, binding.organization_id, binding.virtual_device_list_id,
                   binding.role_key, binding.source_device_list_id,
                   source.external_id AS source_external_id, binding.source_component_key,
                   binding.source_dynamic_category, binding.mode, binding.transform_json,
                   binding.value_type, binding.writable, binding.required, binding.unit,
                   binding.visual_json, binding.effective_from, binding.effective_to,
                   binding.source_snapshot_json, binding.role_metadata_json,
                   binding.created_by, binding.created_at, binding.retired_by, binding.retired_reason
            FROM device.virtual_device_binding binding
            JOIN device.virtual_device parent ON parent.device_list_id = binding.virtual_device_list_id AND parent.organization_id = p_org
            JOIN device.list source ON source.id = binding.source_device_list_id AND source.organization_id = p_org
            WHERE binding.organization_id = p_org ORDER BY binding.virtual_device_list_id, binding.role_key, binding.effective_from, binding.id
        ) projected;
    WHEN 'device-status' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT history.ts, history.id AS device_id, history.value::TEXT,
                   history.prev_value::TEXT, history.field_group, history.field
            FROM device.status history JOIN device.list owner ON owner.id = history.id
            WHERE owner.organization_id = p_org
            ORDER BY history.ts, history.id, history.field_group, history.field,
                     history.value NULLS FIRST, history.prev_value NULLS FIRST
        ) projected;
    WHEN 'energy-raw' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT history.ts, history.device AS device_id, history.channel,
                   history.val::TEXT, history.phase, history.tag, history.domain,
                   history.classifier_source, history.source, history.commodity,
                   history.electrical_source, history.sample_period
            FROM device_em.stats history JOIN device.list owner ON owner.id = history.device
            WHERE owner.organization_id = p_org
            ORDER BY history.ts, history.device, history.channel NULLS FIRST,
                     history.phase NULLS FIRST, history.tag, history.domain,
                     history.classifier_source NULLS FIRST, history.source NULLS FIRST,
                     history.commodity, history.electrical_source NULLS FIRST,
                     history.sample_period NULLS FIRST, history.val NULLS FIRST
        ) projected;
    WHEN 'energy-15min' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT history.bucket, history.device AS device_id, history.phase,
                   history.channel, history.tag, history.domain, history.sum_val::TEXT,
                   history.sample_count::TEXT, history.min_val::TEXT, history.max_val::TEXT,
                   history.commodity, history.electrical_source, history.source_kind,
                   history.source_expiry_id::TEXT, history.minute_mask, history.minute_vals
            FROM device_em.energy_15min history JOIN device.list owner ON owner.id = history.device
            WHERE owner.organization_id = p_org
            ORDER BY history.bucket, history.device, history.tag, history.domain,
                     history.phase NULLS FIRST, history.channel NULLS FIRST
        ) projected;
    WHEN 'sensor-15min' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT history.bucket, history.device AS device_id, history.source,
                   history.kind, history.channel, history.sum_val::TEXT,
                   history.sample_count::TEXT, history.min_val::TEXT, history.max_val::TEXT
            FROM device_sensor.numeric_15min history JOIN device.list owner ON owner.id = history.device
            WHERE owner.organization_id = p_org
            ORDER BY history.bucket, history.device, history.source, history.kind, history.channel NULLS FIRST
        ) projected;
    WHEN 'sensor-events' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT history.ts, history.device AS device_id, history.source,
                   history.kind, history.channel, history.state, history.observation
            FROM device_sensor.events history JOIN device.list owner ON owner.id = history.device
            WHERE owner.organization_id = p_org
            ORDER BY history.ts, history.device, history.source, history.kind,
                     history.channel NULLS FIRST, history.state, history.observation
        ) projected;
    WHEN 'visual-assets' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT id, organization_id, 'files/' || id::TEXT AS file,
                   sha256, content_type, size_bytes, label, uploaded_by, context, created
            FROM device.visual_asset WHERE organization_id = p_org ORDER BY id
        ) projected;
    WHEN 'blu-devices' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device_list_id",
                   subject."organization_id",
                   subject."stable_id",
                   subject."ble_address",
                   subject."product_name",
                   subject."model_id",
                   subject."source_components_json",
                   subject."capability",
                   subject."created_at",
                   subject."updated_at",
                   subject."deleted_at",
                   subject."visual_json",
                   subject."image_asset_id"
            FROM device.blu_device subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'blu-transports' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."blu_device_list_id",
                   subject."organization_id",
                   subject."mode",
                   subject."is_primary",
                   subject."can_write",
                   subject."shelly_device_list_id",
                   subject."host_adapter_id",
                   subject."assistant_device_list_id",
                   subject."serial_port_ref",
                   subject."enabled",
                   subject."key_distributed_at",
                   subject."last_seen_at",
                   subject."last_rssi",
                   subject."created_at",
                   subject."updated_at"
            FROM device.blu_transport subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'blu-transport-components' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."transport_id",
                   subject."component_key",
                   subject."position",
                   subject."component_json"
            FROM device.blu_transport_component subject JOIN device.blu_transport owner ON owner.id = subject.transport_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'blu-provenance' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."blu_device_list_id",
                   subject."component_key",
                   subject."transport_id",
                   subject."rssi",
                   subject."received_at",
                   subject."source_payload_json"
            FROM device.blu_sample_provenance subject JOIN device.list owner ON owner.id = subject.blu_device_list_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'blu-key-events' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."blu_device_list_id",
                   subject."organization_id",
                   subject."event_type",
                   subject."transport_id",
                   subject."actor_id",
                   subject."reason",
                   subject."created_at"
            FROM device.blu_key_event subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'virtual-binding-events' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."binding_id",
                   subject."virtual_device_list_id",
                   subject."event_type",
                   subject."old_source_json",
                   subject."new_source_json",
                   subject."actor_id",
                   subject."reason",
                   subject."created_at"
            FROM device.virtual_device_binding_event subject JOIN device.virtual_device owner ON owner.device_list_id = subject.virtual_device_list_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'virtual-provenance' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."ts",
                   subject."organization_id",
                   subject."virtual_device_list_id",
                   subject."binding_id",
                   subject."role_key",
                   subject."source_device_list_id",
                   subject."source_external_id",
                   subject."source_component_key",
                   subject."source_ts",
                   subject."created_at"
            FROM device.virtual_device_sample_source subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'virtual-projected-samples' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."ts",
                   subject."organization_id",
                   subject."virtual_device_list_id",
                   subject."binding_id",
                   subject."role_key",
                   subject."series",
                   subject."field",
                   subject."value",
                   subject."prev_value",
                   subject."source_device_list_id",
                   subject."source_external_id",
                   subject."source_component_key",
                   subject."source_ts",
                   subject."created_at"
            FROM device.virtual_device_projected_sample subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'virtual-metadata' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."host_shelly_id",
                   subject."component_key",
                   subject."glyph",
                   subject."color",
                   subject."gradient",
                   subject."promoted_at",
                   subject."image_path",
                   subject."created",
                   subject."updated",
                   subject."measurement",
                   subject."host_device_id"
            FROM device.virtual_metadata subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'device-serves' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."source_device_id",
                   subject."target_kind",
                   subject."target_id",
                   subject."relation",
                   subject."weight"::TEXT AS "weight",
                   subject."created_at",
                   subject."updated_at",
                   subject."source_device_ref",
                   subject."target_device_ref"
            FROM device.device_serves subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'group-serves' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."source_group_id",
                   subject."target_kind",
                   subject."target_id",
                   subject."relation",
                   subject."weight"::TEXT AS "weight",
                   subject."created_at",
                   subject."updated_at"
            FROM organization.group_serves subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'hardware-replacements' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."old_device_id",
                   subject."new_device_id",
                   subject."old_external_id",
                   subject."new_external_id",
                   subject."confirmed_by",
                   subject."compatibility",
                   subject."mapping",
                   subject."created_at",
                   subject."binding_mapping"
            FROM device.hardware_replacement_audit subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'retired-identities' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."external_id",
                   subject."organization_id",
                   subject."device_id",
                   subject."retired_at",
                   subject."reason"
            FROM device.retired_external_identity subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-1h' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."bucket",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."commodity",
                   subject."electrical_source",
                   subject."sum_val"::TEXT AS "sum_val",
                   subject."sample_count"::TEXT AS "sample_count",
                   subject."min_val"::TEXT AS "min_val",
                   subject."max_val"::TEXT AS "max_val"
            FROM device_em.energy_1h subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-1d' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."bucket",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."commodity",
                   subject."electrical_source",
                   subject."sum_val"::TEXT AS "sum_val",
                   subject."sample_count"::TEXT AS "sample_count",
                   subject."min_val"::TEXT AS "min_val",
                   subject."max_val"::TEXT AS "max_val"
            FROM device_em.energy_1d subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-1mo' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."bucket",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."commodity",
                   subject."electrical_source",
                   subject."sum_val"::TEXT AS "sum_val",
                   subject."sample_count"::TEXT AS "sample_count",
                   subject."min_val"::TEXT AS "min_val",
                   subject."max_val"::TEXT AS "max_val"
            FROM device_em.energy_1mo subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-cost-days' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."channel",
                   subject."day_start",
                   subject."day_end",
                   subject."zone",
                   subject."state",
                   subject."import_tariff_id",
                   subject."export_tariff_id",
                   subject."first_bucket",
                   subject."bucket_rows",
                   subject."returned_rows",
                   subject."consumption"::TEXT AS "consumption",
                   subject."returned"::TEXT AS "returned",
                   subject."cost"::TEXT AS "cost",
                   subject."day_cost"::TEXT AS "day_cost",
                   subject."night_cost"::TEXT AS "night_cost",
                   subject."export_credit"::TEXT AS "export_credit",
                   subject."built_at"
            FROM device_em.energy_cost_day subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-cost-log' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."device",
                   subject."day"
            FROM device_em.energy_cost_log subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-total-log' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."device",
                   subject."day",
                   subject."logged_at"
            FROM device_em.energy_total_log subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-lifetime' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."channel",
                   subject."tag",
                   subject."last_value_wh"::TEXT AS "last_value_wh",
                   subject."lifetime_offset_wh"::TEXT AS "lifetime_offset_wh",
                   subject."last_seen_ts",
                   subject."last_reset_ts",
                   subject."reset_count",
                   subject."domain",
                   subject."commodity",
                   subject."electrical_source"
            FROM device_em.lifetime_counters subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-counter-readings' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."bucket",
                   subject."device",
                   subject."channel",
                   subject."meter_id",
                   subject."meter_ts",
                   subject."received_at",
                   subject."act_wh"::TEXT AS "act_wh",
                   subject."act_ret_wh"::TEXT AS "act_ret_wh"
            FROM device_em.em_counter_reading subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-gaps' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."channel",
                   subject."gap_from",
                   subject."gap_to",
                   subject."reported_at"
            FROM device_em.em_device_gap subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-incomplete-ranges' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."device",
                   subject."channel",
                   subject."kind",
                   subject."tag",
                   subject."range_from",
                   subject."range_to",
                   subject."expected_wh"::TEXT AS "expected_wh",
                   subject."stored_wh"::TEXT AS "stored_wh",
                   subject."detected_at",
                   subject."resolved_at",
                   subject."reason"
            FROM device_em.em_incomplete_range subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-held-records' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."device",
                   subject."channel",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."ts",
                   subject."val"::TEXT AS "val",
                   subject."sample_period",
                   subject."source",
                   subject."pull_from"::TEXT AS "pull_from",
                   subject."reason",
                   subject."held_at"
            FROM device_em.em_record_hold subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-completeness' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."channel",
                   subject."scanned_to",
                   subject."counter_checked_to",
                   subject."counter_day_checked_to",
                   subject."meter_checked_at"
            FROM device_em.em_completeness_state subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-sync' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."channel",
                   subject."created"::TEXT AS "created",
                   subject."recorded",
                   subject."history_sealed_at",
                   subject."period",
                   subject."period_at",
                   subject."closed_to"
            FROM device_em.sync subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-rollup-dirty' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."bucket",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."first_dirty",
                   subject."last_dirty",
                   subject."blocked_at",
                   subject."blocked_reason",
                   subject."abandoned_at",
                   subject."ready_at"
            FROM device_em.rollup_dirty subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-rollup-abandoned' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."bucket",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."blocked_reason",
                   subject."first_dirty",
                   subject."blocked_at",
                   subject."correction_window",
                   subject."abandoned_at"
            FROM device_em.rollup_abandoned subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-held-evidence' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."abandoned_id"::TEXT AS "abandoned_id",
                   subject."ts",
                   subject."device",
                   subject."tag",
                   subject."domain",
                   subject."phase",
                   subject."channel",
                   subject."val"::TEXT AS "val",
                   subject."source",
                   subject."sample_period",
                   subject."commodity",
                   subject."electrical_source"
            FROM device_em.rollup_held_evidence subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-power-peaks' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."bucket",
                   subject."peak_w"::TEXT AS "peak_w"
            FROM device_em.power_peak_1h subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-classifications' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."device",
                   subject."component_key",
                   subject."tag",
                   subject."domain",
                   subject."channel",
                   subject."classifier_source",
                   subject."declared_at",
                   subject."declared_by"
            FROM fm.energy_classification subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-classification-history' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."ts",
                   subject."device",
                   subject."component_key",
                   subject."who",
                   subject."old_tag",
                   subject."old_domain",
                   subject."new_tag",
                   subject."new_domain",
                   subject."source"
            FROM fm.energy_classification_audit subject JOIN device.list owner ON owner.id = subject.device
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'logical-meters' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."name",
                   subject."utility_type",
                   subject."role",
                   subject."kind_id",
                   subject."phase_mode",
                   subject."aggregation_mode",
                   subject."parent_meter_id"::TEXT AS "parent_meter_id",
                   subject."group_id",
                   subject."location_id",
                   subject."cost_center",
                   subject."virtual_formula",
                   subject."origin",
                   subject."created_at",
                   subject."updated_at",
                   subject."energy_source"
            FROM fm.logical_meter subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'logical-meter-points' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."logical_meter_id"::TEXT AS "logical_meter_id",
                   subject."device",
                   subject."component_key",
                   subject."channel",
                   subject."phase",
                   subject."tag",
                   subject."electrical_domain",
                   subject."direction_hint",
                   subject."current_type"
            FROM fm.logical_meter_point subject JOIN fm.logical_meter owner ON owner.id = subject.logical_meter_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'logical-meter-history' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."meter_id"::TEXT AS "meter_id",
                   subject."revision"::TEXT AS "revision",
                   subject."effective_from",
                   subject."effective_to",
                   subject."role",
                   subject."kind_id",
                   subject."change_source",
                   subject."source_reference",
                   subject."changed_by",
                   subject."created_at"
            FROM fm.logical_meter_meaning_history subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'meter-connections' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."meter_id"::TEXT AS "meter_id",
                   subject."from_node",
                   subject."to_node",
                   subject."positive_direction",
                   subject."created_at"
            FROM fm.meter_connection subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-sources' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."slug",
                   subject."display_name",
                   subject."description",
                   subject."attributes",
                   subject."created_at"
            FROM organization.energy_source subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariffs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."currency",
                   subject."timezone",
                   subject."billing_day",
                   subject."kind",
                   subject."standing_charge"::TEXT AS "standing_charge",
                   subject."standing_charge_period",
                   subject."vat_pct"::TEXT AS "vat_pct",
                   subject."demand_rate"::TEXT AS "demand_rate",
                   subject."created",
                   subject."updated",
                   subject."demand",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference",
                   subject."blocks",
                   subject."taxes",
                   subject."commodity",
                   subject."billed_unit"
            FROM organization.tariff subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-assignments' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."tariff_id",
                   subject."scope_level",
                   subject."dashboard_id",
                   subject."device_external_id",
                   subject."channel",
                   subject."device_id",
                   subject."location_id"
            FROM organization.tariff_assignment subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-export-assignments' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."tariff_id",
                   subject."scope_level",
                   subject."dashboard_id",
                   subject."location_id",
                   subject."device_id",
                   subject."channel"
            FROM organization.tariff_export_assignment subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-components' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."tariff_id",
                   subject."code",
                   subject."name",
                   subject."sequence",
                   subject."charge_type",
                   subject."charge_class",
                   subject."basis",
                   subject."rate"::TEXT AS "rate",
                   subject."applies_to",
                   subject."taxable",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference"
            FROM organization.tariff_price_component subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-charge-classes' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."key_name",
                   subject."display_name"
            FROM organization.tariff_charge_class subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-seasons' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tariff_id",
                   subject."start_md",
                   subject."end_md"
            FROM organization.tariff_season subject JOIN organization.tariff owner ON owner.id = subject.tariff_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-windows' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."season_id",
                   subject."days_mask",
                   subject."start_time",
                   subject."end_time",
                   subject."price"::TEXT AS "price",
                   subject."band"
            FROM organization.tariff_window subject JOIN organization.tariff_season season ON season.id = subject.season_id JOIN organization.tariff owner ON owner.id = season.tariff_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-live-prices' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."tariff_id",
                   subject."ts",
                   subject."price"::TEXT AS "price"
            FROM organization.tariff_live_price subject JOIN organization.tariff owner ON owner.id = subject.tariff_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-live-sources' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."tariff_id",
                   subject."mode",
                   subject."provider",
                   subject."created",
                   subject."updated"
            FROM organization.tariff_live_source subject JOIN organization.tariff owner ON owner.id = subject.tariff_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'energy-cost-price-log' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."tariff_id",
                   subject."from_ts"
            FROM device_em.energy_cost_price_log subject JOIN organization.tariff owner ON owner.id = subject.tariff_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'bill-actuals' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."period_start",
                   subject."period_end",
                   subject."actual_cost"::TEXT AS "actual_cost",
                   subject."currency",
                   subject."created_at",
                   subject."updated_at",
                   subject."utility_account_id",
                   subject."meter_identifier",
                   subject."service_point_identifier"
            FROM organization.bill_actuals subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'emission-factors' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."commodity",
                   subject."billed_unit",
                   subject."region",
                   subject."accounting_basis",
                   subject."emissions_scope",
                   subject."factor_kg_per_unit"::TEXT AS "factor_kg_per_unit",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference",
                   subject."revision",
                   subject."created_at"
            FROM organization.emission_factor subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'carbon-prices' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."name",
                   subject."price_type",
                   subject."applies_to_scope",
                   subject."currency",
                   subject."amount_per_tonne"::TEXT AS "amount_per_tonne",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference",
                   subject."revision",
                   subject."created_at"
            FROM organization.carbon_price subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'gas-calorific-values' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."pricing_zone_id"::TEXT AS "pricing_zone_id",
                   subject."gas_day",
                   subject."value"::TEXT AS "value",
                   subject."unit",
                   subject."weighting",
                   subject."rounding_rule",
                   subject."revision",
                   subject."published_at",
                   subject."source_reference",
                   subject."created_at"
            FROM organization.gas_calorific_value subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'gas-profiles' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."device_id",
                   subject."channel",
                   subject."pricing_zone_id"::TEXT AS "pricing_zone_id",
                   subject."metered_unit",
                   subject."billed_unit",
                   subject."volume_state",
                   subject."correction_mode",
                   subject."correction_factor"::TEXT AS "correction_factor",
                   subject."metric_factor"::TEXT AS "metric_factor",
                   subject."energy_divisor"::TEXT AS "energy_divisor",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference",
                   subject."revision",
                   subject."created_at",
                   subject."unit_override_reason"
            FROM organization.gas_conversion_profile subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'gas-pricing-zones' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."name",
                   subject."zone_kind",
                   subject."external_code",
                   subject."timezone",
                   subject."day_boundary"
            FROM organization.gas_pricing_zone subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'pool-policies' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."pool_id",
                   subject."site_id"::TEXT AS "site_id",
                   subject."policy",
                   subject."created_at",
                   subject."updated_at"
            FROM organization.italia_pool_chemistry_policy subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'pool-register' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."site_id"::TEXT AS "site_id",
                   subject."pool_id",
                   subject."register_date",
                   subject."entry",
                   subject."value",
                   subject."accepted_by",
                   subject."accepted_at"
            FROM organization.italia_pool_register_entry subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'baseline-exclusions' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."from_day",
                   subject."to_day",
                   subject."reason",
                   subject."created_by",
                   subject."created_at"
            FROM fm.baseline_exclusion subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'baseline-change-points' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."scope_type",
                   subject."device",
                   subject."channel",
                   subject."tag",
                   subject."state",
                   subject."direction",
                   subject."changed_on",
                   subject."cusum_value"::TEXT AS "cusum_value",
                   subject."residual_days",
                   subject."detected_at"
            FROM fm.baseline_change_point subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'baseline-residuals' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."scope_type",
                   subject."device",
                   subject."channel",
                   subject."tag",
                   subject."local_day",
                   subject."z_median"::TEXT AS "z_median",
                   subject."bucket_count",
                   subject."computed_at"
            FROM fm.baseline_residual_day subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'baselines' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."scope_type",
                   subject."device",
                   subject."channel",
                   subject."tag",
                   subject."hour_of_week",
                   subject."bin_scheme",
                   subject."p25_val"::TEXT AS "p25_val",
                   subject."median_val"::TEXT AS "median_val",
                   subject."p75_val"::TEXT AS "p75_val",
                   subject."sample_count",
                   subject."weeks_observed",
                   subject."first_seen_day",
                   subject."window_from_day",
                   subject."excluded_days",
                   subject."timezone",
                   subject."window_days",
                   subject."computed_at"
            FROM fm.hour_of_week_baseline subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'temperature-baselines' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."scope_type",
                   subject."device",
                   subject."channel",
                   subject."tag",
                   subject."temp_band",
                   subject."hour_of_week",
                   subject."bin_scheme",
                   subject."p25_val"::TEXT AS "p25_val",
                   subject."median_val"::TEXT AS "median_val",
                   subject."p75_val"::TEXT AS "p75_val",
                   subject."sample_count",
                   subject."weeks_observed",
                   subject."band_min_val"::TEXT AS "band_min_val",
                   subject."band_max_val"::TEXT AS "band_max_val",
                   subject."temp_device",
                   subject."temp_source",
                   subject."first_seen_day",
                   subject."window_from_day",
                   subject."excluded_days",
                   subject."timezone",
                   subject."window_days",
                   subject."computed_at"
            FROM fm.hour_of_week_baseline_temp subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboards' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."created",
                   subject."updated",
                   subject."name",
                   subject."group_id",
                   subject."dashboard_type",
                   subject."organization_id",
                   subject."location_id",
                   subject."tag_id",
                   subject."is_default",
                   subject."owner_user_id"
            FROM ui.dashboard subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-items' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."dashboard",
                   subject."order",
                   subject."size",
                   subject."kind",
                   subject."mobile_layout",
                   subject."device_id",
                   subject."entity_sub_id",
                   subject."group_id",
                   subject."location_id",
                   subject."tag_id",
                   subject."action_id",
                   subject."widget_kind",
                   subject."widget_config",
                   subject."grid_x",
                   subject."grid_y",
                   subject."grid_w",
                   subject."grid_h"
            FROM ui.dashboard_item subject JOIN ui.dashboard owner ON owner.id = subject.dashboard
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-settings' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."dashboard_id",
                   subject."tariff"::TEXT AS "tariff",
                   subject."currency",
                   subject."default_range",
                   subject."refresh_interval",
                   subject."enabled_metrics",
                   subject."chart_settings",
                   subject."created",
                   subject."updated",
                   subject."tariff_mode",
                   subject."day_rate"::TEXT AS "day_rate",
                   subject."night_rate"::TEXT AS "night_rate",
                   subject."day_start",
                   subject."day_end",
                   subject."tariff_timezone",
                   subject."tariff_windows",
                   subject."tariff_weekend_override",
                   subject."tariff_holidays",
                   subject."emission_factor_g_per_kwh"::TEXT AS "emission_factor_g_per_kwh",
                   subject."emission_factor_mbm_g_per_kwh"::TEXT AS "emission_factor_mbm_g_per_kwh",
                   subject."co2_budget_kg"::TEXT AS "co2_budget_kg",
                   subject."tariff_id",
                   subject."peak_device_ids",
                   subject."pv_mode",
                   subject."pv_grid_refs",
                   subject."pv_generation_refs"
            FROM ui.dashboard_settings subject JOIN ui.dashboard owner ON owner.id = subject.dashboard_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-templates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."key",
                   subject."label",
                   subject."description",
                   subject."dashboard_type",
                   subject."seed",
                   subject."is_builtin",
                   subject."created_at",
                   subject."updated_at"
            FROM ui.dashboard_template subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-actions' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."name",
                   subject."udf",
                   subject."organization_id"
            FROM ui.dashboard_item_action subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-device-refs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."dashboard_id",
                   subject."role",
                   subject."ordinal",
                   subject."device_id",
                   subject."channel"
            FROM ui.dashboard_device_ref subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-ref-state' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."dashboard_id",
                   subject."peak_is_set",
                   subject."pv_grid_is_set",
                   subject."pv_generation_is_set"
            FROM ui.dashboard_device_ref_state subject JOIN ui.dashboard owner ON owner.id = subject.dashboard_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'report-templates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."description",
                   subject."kind",
                   subject."params",
                   subject."sections_enabled",
                   subject."created_by",
                   subject."created_at",
                   subject."updated_at"
            FROM organization.report_templates subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'report-selectors' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."template_id",
                   subject."selector"
            FROM ui.report_template_device_selector subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'report-device-refs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."template_id",
                   subject."selector",
                   subject."ordinal",
                   subject."device_id"
            FROM ui.report_template_device_ref subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'report-configs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."report_type",
                   subject."params",
                   subject."created",
                   subject."updated",
                   subject."organization_id",
                   subject."name"
            FROM logging.report_configs subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'report-instances' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."report_config_id",
                   subject."timestamp", 'files/report-' || subject.id::TEXT AS file
            FROM logging.report_instances subject JOIN logging.report_configs owner ON owner.id = subject.report_config_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'audit-log' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."ts",
                   subject."event_type",
                   subject."username",
                   subject."shelly_id",
                   subject."method",
                   subject."success",
                   subject."shelly_ids",
                   subject."organization_id",
                   subject."device_id",
                   subject."device_ids",
                   subject."actor_user_id",
                   subject."agent_key_id",
                   subject."correlation_id",
                   subject."provider_support"
            FROM logging.audit_log subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'authz-audit' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."actor_id",
                   subject."action",
                   subject."target_type",
                   subject."target_id",
                   subject."created_at"
            FROM organization.authz_audit subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'event-journal' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."event_type",
                   subject."resource_kind",
                   subject."resource_id",
                   subject."job_id",
                   subject."device_ids",
                   subject."job_kind",
                   subject."user_id",
                   subject."occurred_at"
            FROM fm.event_journal subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'dashboard-activity' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."dashboard_id",
                   subject."organization_id",
                   subject."actor_user_id",
                   subject."event_kind",
                   subject."occurred_at"
            FROM ui.dashboard_activity_log subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'backup-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."mode",
                   subject."status",
                   subject."created_at",
                   subject."started_at",
                   subject."finished_at",
                   subject."created_by",
                   subject."control_state",
                   subject."cancel_requested_at"
            FROM organization.backup_jobs subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'firmware-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."mode",
                   subject."status",
                   subject."created_at",
                   subject."started_at",
                   subject."finished_at",
                   subject."created_by",
                   subject."control_state",
                   subject."cancel_requested_at"
            FROM organization.firmware_jobs subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'credential-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."mode",
                   subject."status",
                   subject."created_at",
                   subject."started_at",
                   subject."finished_at",
                   subject."created_by",
                   subject."control_state",
                   subject."cancel_requested_at"
            FROM organization.credential_jobs subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'certificate-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."certificate_id",
                   subject."slot",
                   subject."status",
                   subject."created_at",
                   subject."started_at",
                   subject."finished_at",
                   subject."created_by",
                   subject."control_state",
                   subject."cancel_requested_at"
            FROM organization.certificate_jobs subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'backup-units' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."job_id",
                   subject."tenant_id",
                   subject."device_id",
                   subject."backup_id",
                   subject."status",
                   subject."phase",
                   subject."picked_up_at",
                   subject."finished_at",
                   subject."logical_device_id",
                   subject."execution_id",
                   subject."dispatch_state",
                   subject."outcome_state"
            FROM organization.backup_units subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'firmware-units' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."job_id",
                   subject."tenant_id",
                   subject."device_id",
                   subject."status",
                   subject."phase",
                   subject."progress_percent",
                   subject."previous_version",
                   subject."previous_fw_id",
                   subject."final_version",
                   subject."final_fw_id",
                   subject."picked_up_at",
                   subject."finished_at",
                   subject."logical_device_id",
                   subject."execution_id",
                   subject."dispatch_state",
                   subject."outcome_state"
            FROM organization.firmware_units subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'certificate-pushes' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."job_id",
                   subject."certificate_id",
                   subject."device_id",
                   subject."slot",
                   subject."status",
                   subject."applied_at",
                   subject."requires_reboot",
                   subject."retry_count",
                   subject."tenant_id",
                   subject."picked_up_at",
                   subject."logical_device_id",
                   subject."execution_id",
                   subject."dispatch_state",
                   subject."outcome_state",
                   subject."finished_at"
            FROM organization.certificate_pushes subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'credential-pushes' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."job_id",
                   subject."device_id",
                   subject."status",
                   subject."applied_at",
                   subject."retry_count",
                   subject."tenant_id",
                   subject."picked_up_at",
                   subject."logical_device_id",
                   subject."execution_id",
                   subject."dispatch_state",
                   subject."outcome_state",
                   subject."finished_at"
            FROM organization.credential_pushes subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'certificates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."name",
                   subject."kind",
                   subject."pem",
                   subject."fingerprint_sha256",
                   subject."subject_cn",
                   subject."issuer_cn",
                   subject."sans",
                   subject."key_algo",
                   subject."chain_depth",
                   subject."basic_constraints_ca",
                   subject."not_before",
                   subject."not_after",
                   subject."slot_compat",
                   subject."device_compatible",
                   subject."incompat_reasons",
                   subject."source",
                   subject."created_at",
                   subject."created_by",
                   subject."last_used_at",
                   subject."superseded_by",
                   subject."metadata",
                   subject."tags"
            FROM organization.certificates subject
            WHERE subject.tenant_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-identities' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."subject_type",
                   subject."subject_id",
                   subject."display_name",
                   subject."security_model",
                   subject."transport",
                   subject."risk_level",
                   subject."status",
                   subject."expected_external_id",
                   subject."reported_external_ids",
                   subject."last_seen_at",
                   subject."created_at",
                   subject."updated_at",
                   subject."scope_kind",
                   subject."scope_ref"
            FROM organization.device_ingress_identity subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-connections' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."identity_id",
                   subject."credential_id",
                   subject."reported_external_id",
                   subject."observed_transport",
                   subject."result",
                   subject."reason_code",
                   subject."remote_address_hash",
                   subject."user_agent",
                   subject."created_at",
                   subject."disconnected_at",
                   subject."disconnect_reason"
            FROM organization.device_ingress_connection subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-rejections' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."identity_id",
                   subject."credential_id",
                   subject."waiting_room_id",
                   subject."reason_code",
                   subject."severity",
                   subject."reported_external_id",
                   subject."observed_transport",
                   subject."created_at",
                   subject."resolved_at",
                   subject."resolved_by",
                   subject."resolution_note"
            FROM organization.device_ingress_rejection subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-rotation-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."batch_id",
                   subject."identity_id",
                   subject."old_credential_id",
                   subject."new_credential_id",
                   subject."state",
                   subject."error_code",
                   subject."claimed_at",
                   subject."sent_at",
                   subject."created_by",
                   subject."created_at",
                   subject."updated_at"
            FROM organization.device_ingress_rotation_job subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-waiting-room' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."state",
                   subject."reported_external_id",
                   subject."observed_transport",
                   subject."security_model",
                   subject."risk_level",
                   subject."profile_id",
                   subject."first_seen_at",
                   subject."last_seen_at",
                   subject."attempt_count",
                   subject."approved_identity_id",
                   subject."approved_at",
                   subject."rejected_at",
                   subject."rejection_reason",
                   subject."trusted_ca",
                   subject."enrollment_token_id"
            FROM organization.device_ingress_waiting_room subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'ingress-credentials' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."identity_id",
                   subject."credential_type",
                   subject."state",
                   subject."certificate_id",
                   subject."certificate_fingerprint",
                   subject."not_before",
                   subject."not_after",
                   subject."last_used_at",
                   subject."created_at",
                   subject."updated_at"
            FROM organization.device_ingress_credential subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'private-automations' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."tenant_id",
                   subject."owner_user_id",
                   subject."owner_credential_id",
                   subject."name",
                   subject."device_ids",
                   subject."schedule_json",
                   subject."method",
                   subject."params_json",
                   subject."deployment_state",
                   subject."execution_state",
                   subject."flow_id",
                   subject."revision"::TEXT AS "revision",
                   subject."created_at",
                   subject."updated_at"
            FROM fm.scoped_automation subject
            WHERE subject.tenant_id = p_org AND subject.owner_user_id = p_actor AND subject.owner_credential_id IS NULL
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'private-automation-invocations' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."automation_id",
                   subject."invocation_id",
                   subject."status",
                   subject."created_at",
                   subject."completed_at"
            FROM fm.scoped_automation_invocation subject JOIN fm.scoped_automation owner ON owner.id = subject.automation_id
            WHERE owner.tenant_id = p_org AND owner.owner_user_id = p_actor AND owner.owner_credential_id IS NULL
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-rules' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."kind",
                   subject."enabled",
                   subject."severity",
                   subject."scope",
                   subject."dedupe_window_sec",
                   subject."cooldown_sec",
                   subject."owner_user_id",
                   subject."summary_template",
                   subject."message_template",
                   subject."auto_resolve",
                   subject."config",
                   subject."created_at",
                   subject."updated_at",
                   subject."group_by",
                   subject."delivery_mode",
                   subject."digest_window_minutes",
                   subject."runbook_url",
                   subject."condition_family",
                   subject."condition_subkind",
                   subject."labels_template",
                   subject."template_id",
                   subject."deleted_at",
                   subject."active_window",
                   subject."trigger_once"
            FROM notifications.alert_rules subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-rule-templates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."template_key",
                   subject."category",
                   subject."label",
                   subject."description",
                   subject."kind",
                   subject."severity",
                   subject."scope",
                   subject."config",
                   subject."dedupe_window_sec",
                   subject."cooldown_sec",
                   subject."summary_template",
                   subject."message_template",
                   subject."auto_resolve",
                   subject."created_at",
                   subject."organization_id",
                   subject."author_user_id",
                   subject."updated_at",
                   subject."active_window",
                   subject."available",
                   subject."unavailable_reason"
            FROM notifications.alert_rule_templates subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-device-scope' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."rule_id",
                   subject."device_id"
            FROM notifications.alert_rule_device_scope subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-entity-scope' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."rule_id",
                   subject."ordinal",
                   subject."device_id",
                   subject."entity_suffix",
                   subject."virtual_entity_id"
            FROM notifications.alert_rule_entity_scope subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-template-device-scope' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."template_id",
                   subject."ordinal",
                   subject."device_id"
            FROM notifications.alert_rule_template_device_scope subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-template-entity-scope' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."template_id",
                   subject."ordinal",
                   subject."device_id",
                   subject."entity_suffix",
                   subject."virtual_entity_id"
            FROM notifications.alert_rule_template_entity_scope subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'destination-groups' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."description",
                   subject."enabled",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.destination_groups subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'routing-policies' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."parent_policy_id"::TEXT AS "parent_policy_id",
                   subject."name",
                   subject."sort_order",
                   subject."label_matchers",
                   subject."severity_matchers",
                   subject."resource_selectors",
                   subject."contact_points",
                   subject."grouping_keys",
                   subject."mute_windows",
                   subject."runtime_silences",
                   subject."inhibition_rules",
                   subject."escalation_stages",
                   subject."enabled",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.routing_policies subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'on-call-schedules' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."name",
                   subject."timezone",
                   subject."rotation_rules",
                   subject."overrides",
                   subject."target",
                   subject."enabled",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.on_call_schedules subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'message-templates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."description",
                   subject."bodies",
                   subject."fallback_text",
                   subject."created_at",
                   subject."updated_at",
                   subject."migrated_from_email_template_id"
            FROM notifications.message_template subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'email-templates' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."name",
                   subject."description",
                   subject."subject_template",
                   subject."html_template",
                   subject."text_template",
                   subject."attachments",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.email_templates subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'email-assets' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."filename",
                   subject."content_type",
                   subject."size_bytes",
                   subject."sha256",
                   'files/email-' || subject.id::TEXT AS file,
                   subject."created_at"
            FROM notifications.email_assets subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'maintenance-windows' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."scope_type",
                   subject."scope_ids",
                   subject."starts_at",
                   subject."ends_at",
                   subject."recurrence_rule",
                   subject."reason",
                   subject."created_by",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.maintenance_windows subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'notification-suppressions' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."channel_type",
                   subject."recipient",
                   subject."recipient_key",
                   subject."reason",
                   subject."provider",
                   subject."provider_message_id",
                   subject."active",
                   subject."created_at",
                   subject."updated_at",
                   subject."last_seen_at"
            FROM notifications.notification_suppressions subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-annotations' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."alert_instance_id",
                   subject."organization_id",
                   subject."author_user_id",
                   subject."body",
                   subject."created_at",
                   subject."edited_at",
                   subject."author_display_name"
            FROM notifications.alert_annotations subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'delivery-jobs' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."alert_id",
                   subject."inbox_item_id",
                   subject."endpoint_id",
                   subject."state",
                   subject."created_at",
                   subject."completed_at",
                   subject."attempt_count",
                   subject."processing_started_at"
            FROM notifications.delivery_jobs subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'delivery-groups' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."rule_id",
                   subject."group_key",
                   subject."first_alert_at",
                   subject."last_alert_at",
                   subject."last_notified_at",
                   subject."resolved_at",
                   subject."state",
                   subject."member_count"
            FROM notifications.delivery_group subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'delivery-recipient-audit' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."alert_id"::TEXT AS "alert_id",
                   subject."rule_id"::TEXT AS "rule_id",
                   subject."channel_id"::TEXT AS "channel_id",
                   subject."channel_kind",
                   subject."recipient_hash",
                   subject."recipient_raw",
                   subject."raw_expires_at",
                   subject."outcome",
                   subject."provider",
                   subject."provider_msg_id",
                   subject."error_code",
                   subject."severity",
                   subject."sent_at"
            FROM notifications.delivery_recipient_audit subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'provider-receipts' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."endpoint_id",
                   subject."provider",
                   subject."kind",
                   subject."provider_message_id",
                   subject."recipient",
                   subject."occurred_at",
                   subject."raw_event_type",
                   subject."created_at"
            FROM notifications.provider_receipts subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'inbox-items' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."user_id",
                   subject."kind",
                   subject."state",
                   subject."alert_id",
                   subject."source_subject_type",
                   subject."source_subject_id",
                   subject."title",
                   subject."message",
                   subject."available_actions",
                   subject."created_at",
                   subject."read_at"
            FROM notifications.inbox_items subject
            WHERE subject.organization_id = p_org AND subject.user_id = p_actor
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'digest-items' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."user_id",
                   subject."kind",
                   subject."alert_id",
                   subject."source_subject_type",
                   subject."source_subject_id",
                   subject."title",
                   subject."message",
                   subject."severity",
                   subject."flush_after",
                   subject."created_at",
                   subject."consumed_at"
            FROM notifications.notification_digest_items subject
            WHERE subject.organization_id = p_org AND subject.user_id = p_actor
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'budget-fires' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."rule_id",
                   subject."period_start",
                   subject."threshold_bps",
                   subject."actual_cost"::TEXT AS "actual_cost",
                   subject."budget_amount"::TEXT AS "budget_amount",
                   subject."currency",
                   subject."fired_at"
            FROM notifications.cost_budget_period_fires subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'system-email' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."enabled",
                   subject."from_address",
                   subject."from_name",
                   subject."verification_status",
                   subject."last_verified_at",
                   subject."last_failure_at",
                   subject."created_at",
                   subject."updated_at"
            FROM notifications.system_email_config subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'notification-channels' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."provider",
                   subject."name",
                   subject."enabled",
                   subject."config",
                   subject."last_test_at",
                   subject."last_test_status",
                   subject."last_delivery_at",
                   subject."last_delivery_status",
                   subject."created_at",
                   subject."updated_at",
                   subject."consecutive_failures",
                   subject."last_success_at",
                   subject."last_failure_at",
                   subject."auto_disabled_at",
                   subject."disable_reason",
                   subject."quiet_hours_start",
                   subject."quiet_hours_end",
                   subject."quiet_hours_tz",
                   subject."endpoint_mode"
            FROM notifications.channels subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-instances' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."organization_id",
                   subject."rule_id",
                   subject."rule_kind",
                   subject."state",
                   subject."severity",
                   subject."source_subject_type",
                   subject."source_subject_id",
                   subject."title",
                   subject."message",
                   subject."active_since",
                   subject."last_triggered_at",
                   subject."acknowledged_at",
                   subject."acknowledged_by_user_id",
                   subject."acknowledged_by_display_name",
                   subject."resolved_at",
                   subject."silenced_until",
                   subject."silence_reason",
                   subject."notifications_created_count",
                   subject."delivery_jobs_created_count",
                   subject."ack_comment",
                   subject."last_notified_at",
                   subject."fingerprint",
                   subject."labels",
                   subject."source_device_id",
                   subject."source_entity_suffix",
                   subject."source_location_id",
                   subject."resolved_by_user_id",
                   subject."resolved_by_display_name",
                   subject."silenced_by_user_id",
                   subject."silenced_by_display_name"
            FROM notifications.alert_instances subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-template-scope-state' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."template_id",
                   subject."device_scope_is_set",
                   subject."entity_scope_is_set"
            FROM notifications.alert_rule_template_scope_state subject JOIN notifications.alert_rule_templates owner ON owner.id = subject.template_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-destination-channels' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."rule_id",
                   subject."channel_id",
                   subject."created_at"
            FROM notifications.alert_rule_destination_channels subject JOIN notifications.alert_rules owner ON owner.id = subject.rule_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-destination-groups' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."rule_id",
                   subject."destination_group_id",
                   subject."created_at"
            FROM notifications.alert_rule_destination_groups subject JOIN notifications.alert_rules owner ON owner.id = subject.rule_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'destination-group-members' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."destination_group_id",
                   subject."member_type",
                   subject."member_id",
                   subject."created_at"
            FROM notifications.destination_group_members subject JOIN notifications.destination_groups owner ON owner.id = subject.destination_group_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'alert-transitions' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."alert_id",
                   subject."action",
                   subject."actor_user_id",
                   subject."actor_display_name",
                   subject."data",
                   subject."created_at"
            FROM notifications.alert_transitions subject JOIN notifications.alert_instances owner ON owner.id = subject.alert_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'delivery-attempts' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id",
                   subject."job_id",
                   subject."endpoint_id",
                   subject."state",
                   subject."attempted_at",
                   subject."http_status",
                   subject."provider_code"
            FROM notifications.delivery_attempts subject JOIN notifications.delivery_jobs owner ON owner.id = subject.job_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'delivery-group-members' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."group_id"::TEXT AS "group_id",
                   subject."alert_id",
                   subject."endpoint_id",
                   subject."added_at"
            FROM notifications.delivery_group_member subject JOIN notifications.delivery_group owner ON owner.id = subject.group_id
            WHERE owner.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-component-history' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."organization_id",
                   subject."tariff_id",
                   subject."code",
                   subject."name",
                   subject."sequence",
                   subject."charge_type",
                   subject."charge_class",
                   subject."basis",
                   subject."rate"::TEXT AS "rate",
                   subject."applies_to",
                   subject."taxable",
                   subject."effective_from",
                   subject."effective_to",
                   subject."source_reference",
                   subject."archived_at"
            FROM organization.tariff_price_component_archive_7361 subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    WHEN 'tariff-export-assignment-history' THEN
        OPEN export_cursor FOR SELECT row_to_json(projected)::TEXT AS line FROM (
            SELECT subject."id"::TEXT AS "id",
                   subject."organization_id",
                   subject."tariff_id",
                   subject."scope_level",
                   subject."dashboard_id",
                   subject."location_id",
                   subject."device_id",
                   subject."channel",
                   subject."archived_at"
            FROM organization.tariff_export_assignment_archive_7360 subject
            WHERE subject.organization_id = p_org
        ) projected ORDER BY row_to_json(projected)::TEXT COLLATE "C";
    ELSE RAISE EXCEPTION 'organization_export_unknown_dataset';
    END CASE;
    RETURN export_cursor;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_asset_sources(p_org VARCHAR, p_after UUID, p_limit INTEGER)
RETURNS TABLE(id TEXT, file_path TEXT, sha256 TEXT, size_bytes INTEGER, kind TEXT)
LANGUAGE sql STABLE AS $$
    SELECT asset.id::TEXT, asset.file_path, asset.sha256::TEXT, asset.size_bytes, 'visual'::TEXT
    FROM device.visual_asset asset
    WHERE asset.organization_id = p_org AND (p_after IS NULL OR asset.id > p_after)
    ORDER BY asset.id LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_report_sources(p_org VARCHAR, p_after INTEGER, p_limit INTEGER)
RETURNS TABLE(id TEXT, file_path TEXT, sha256 TEXT, size_bytes INTEGER, kind TEXT)
LANGUAGE sql STABLE AS $$
    SELECT 'report-' || instance.id::TEXT, instance.file_path, NULL::TEXT, NULL::INTEGER, 'report'::TEXT
    FROM logging.report_instances instance
    JOIN logging.report_configs owner ON owner.id = instance.report_config_id AND owner.organization_id = p_org
    WHERE p_after IS NULL OR instance.id > p_after
    ORDER BY instance.id LIMIT p_limit;
$$;
CREATE OR REPLACE FUNCTION organization.fn_export_floorplan_sources(p_org VARCHAR, p_after INTEGER, p_limit INTEGER)
RETURNS TABLE(id TEXT, file_path TEXT, sha256 TEXT, size_bytes INTEGER, kind TEXT)
LANGUAGE sql STABLE AS $$
    SELECT 'floorplan-' || location.id::TEXT, location.metadata#>>'{viz,floorPlan,url}',
           location.metadata#>>'{viz,floorPlan,sha256}',
           (location.metadata#>>'{viz,floorPlan,sizeBytes}')::INTEGER, 'floorplan'::TEXT
    FROM organization.locations location
    WHERE location.organization_id = p_org AND (p_after IS NULL OR location.id > p_after)
      AND location.metadata#>'{viz,floorPlan}' IS NOT NULL
    ORDER BY location.id LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_email_sources(p_org VARCHAR, p_after INTEGER, p_limit INTEGER)
RETURNS TABLE(id INTEGER, sha256 TEXT, size_bytes INTEGER)
LANGUAGE sql STABLE AS $$
    SELECT asset.id, asset.sha256::TEXT, asset.size_bytes
    FROM notifications.email_assets asset
    WHERE asset.organization_id = p_org AND (p_after IS NULL OR asset.id > p_after)
    ORDER BY asset.id LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_email_chunk(p_org VARCHAR, p_id INTEGER, p_offset INTEGER, p_length INTEGER)
RETURNS BYTEA LANGUAGE sql STABLE AS $$
    SELECT substring(asset.bytes FROM p_offset FOR p_length)
    FROM notifications.email_assets asset
    WHERE asset.organization_id = p_org AND asset.id = p_id
      AND p_offset >= 1 AND p_length BETWEEN 1 AND 65536;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_export_floorplan_sources(VARCHAR, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS organization.fn_export_email_sources(VARCHAR, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS organization.fn_export_email_chunk(VARCHAR, INTEGER, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS organization.fn_export_report_sources(VARCHAR, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS organization.fn_export_asset_sources(VARCHAR, UUID, INTEGER);
DROP FUNCTION IF EXISTS organization.fn_export_open_reader(VARCHAR, TEXT, TEXT);
DROP FUNCTION IF EXISTS organization.fn_export_assert_scope(VARCHAR);
