--------------UP
-- The stored sensor rows (20370) are device-owned and leave with their organization;
-- their watermark is one row for every tenant, like the energy totals watermark.
INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column,ownership_kind,delete_order) VALUES
    ('device_sensor.numeric_1d','device','device',1),
    ('device_sensor.numeric_1h','device','device',1),
    ('device_sensor.numeric_1mo','device','device',1),
    ('device_sensor.numeric_total_log','device','device',1)
ON CONFLICT DO NOTHING;
UPDATE organization.deletion_sql_scope scope SET owner_column_type = format_type(attribute.atttypid, attribute.atttypmod)
FROM pg_attribute attribute WHERE scope.relation_name LIKE 'device_sensor.numeric_%'
AND attribute.attrelid = to_regclass(scope.relation_name)
AND attribute.attname = scope.tenant_column AND attribute.attnum > 0 AND NOT attribute.attisdropped
AND scope.owner_column_type IS NULL;
SELECT organization.fn_deletion_refresh_guards();

CREATE OR REPLACE FUNCTION organization.fn_deletion_scope_readiness(p_organization_id text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql STABLE AS $$ BEGIN
    IF p_organization_id !~ '^[A-Za-z0-9_-]{1,120}$' THEN
        RETURN QUERY SELECT jsonb_build_object('ready',false,'reason','organization_identifier_unsupported'); RETURN;
    END IF;
    IF EXISTS(SELECT 1 FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
        WHERE relation.relkind IN ('r','p') AND namespace.nspname IN ('organization','device','device_em','device_sensor','fm','logging','notifications','ui')
        AND relation.relname NOT LIKE 'deletion_%'
        AND namespace.nspname||'.'||relation.relname NOT IN ('device.access_deleted','device.connection_epoch','device.deleted_external_identity','device.device_organization','device.status_batch_receipt','device_em.energy_15min_backfill_log','device_em.energy_cost_watermark','device_em.energy_revision','device_em.energy_total_watermark','device_em.stats_expiry','device_em.stats_retention','device_em.stats_retention_legacy','device_sensor.capture_batch_receipt','device_sensor.capture_watermark','device_sensor.numeric_total_watermark','fm.energy_preset','fm.energy_preset_classification','logging.audit_export_tickets','logging.audit_exports','logging.erased_audit_actor','logging.report_performance_observation','logging.t_history','notifications.tokens','organization.export_job','organization.group_type_policy','organization.list','organization.pat_revoke_schedule','organization.service_user_token_fence','organization.system_runtime_config','organization.user_group_memberships','organization.zitadel_action_inbox','ui.config','ui.dashboard_item_type','ui.menu')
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
--------------DOWN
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

DELETE FROM organization.deletion_sql_scope WHERE relation_name IN
    ('device_sensor.numeric_1d','device_sensor.numeric_1h','device_sensor.numeric_1mo','device_sensor.numeric_total_log');
DROP TRIGGER IF EXISTS organization_deletion_fence ON device_sensor.numeric_1d;
DROP TRIGGER IF EXISTS organization_deletion_fence ON device_sensor.numeric_1h;
DROP TRIGGER IF EXISTS organization_deletion_fence ON device_sensor.numeric_1mo;
DROP TRIGGER IF EXISTS organization_deletion_fence ON device_sensor.numeric_total_log;
