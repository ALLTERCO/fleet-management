--------------UP
-- Unclassified tenant tables block every organization deletion; link uses leave with their tenant, before their link.
INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column,ownership_kind,delete_order) VALUES
    ('organization.device_ingress_enrollment_use','organization_id','tenant',3)
ON CONFLICT DO NOTHING;
UPDATE organization.deletion_sql_scope scope SET owner_column_type = format_type(attribute.atttypid, attribute.atttypmod)
FROM pg_attribute attribute WHERE scope.relation_name = 'organization.device_ingress_enrollment_use'
AND attribute.attrelid = to_regclass(scope.relation_name)
AND attribute.attname = scope.tenant_column AND attribute.attnum > 0 AND NOT attribute.attisdropped
AND scope.owner_column_type IS NULL;
SELECT organization.fn_deletion_refresh_guards();
--------------DOWN
DELETE FROM organization.deletion_sql_scope WHERE relation_name = 'organization.device_ingress_enrollment_use';
DROP TRIGGER IF EXISTS organization_deletion_fence ON organization.device_ingress_enrollment_use;
