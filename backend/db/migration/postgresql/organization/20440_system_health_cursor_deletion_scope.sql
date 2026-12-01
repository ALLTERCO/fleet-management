--------------UP
-- Unclassified tenant tables block every organization deletion; these cursors leave with their tenant.
INSERT INTO organization.deletion_sql_scope(relation_name,tenant_column,ownership_kind,delete_order) VALUES
    ('notifications.system_health_publication_cursors','organization_id','tenant',4)
ON CONFLICT DO NOTHING;
UPDATE organization.deletion_sql_scope scope SET owner_column_type = format_type(attribute.atttypid, attribute.atttypmod)
FROM pg_attribute attribute WHERE scope.relation_name = 'notifications.system_health_publication_cursors'
AND attribute.attrelid = to_regclass(scope.relation_name)
AND attribute.attname = scope.tenant_column AND attribute.attnum > 0 AND NOT attribute.attisdropped
AND scope.owner_column_type IS NULL;
SELECT organization.fn_deletion_refresh_guards();
--------------DOWN
DELETE FROM organization.deletion_sql_scope WHERE relation_name = 'notifications.system_health_publication_cursors';
DROP TRIGGER IF EXISTS organization_deletion_fence ON notifications.system_health_publication_cursors;
