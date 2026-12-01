--------------UP
-- Action variables and their metadata are tenant data; they used to be one file per deployment.
CREATE TABLE IF NOT EXISTS organization.action_variables (
    organization_id VARCHAR(120) NOT NULL REFERENCES organization.profile(id) ON DELETE CASCADE,
    registry text NOT NULL CHECK (registry IN ('action-variables', 'action-variables-meta')),
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, registry, key)
);

CREATE OR REPLACE FUNCTION organization.fn_action_variable_list(p_organization_id text, p_registry text)
RETURNS TABLE(key text, value jsonb) LANGUAGE sql STABLE AS $$
    SELECT v.key, v.value FROM organization.action_variables v
    WHERE v.organization_id = p_organization_id AND v.registry = p_registry
    ORDER BY v.key;
$$;

CREATE OR REPLACE FUNCTION organization.fn_action_variable_get(p_organization_id text, p_registry text, p_key text)
RETURNS TABLE(value jsonb) LANGUAGE sql STABLE AS $$
    SELECT v.value FROM organization.action_variables v
    WHERE v.organization_id = p_organization_id AND v.registry = p_registry AND v.key = p_key;
$$;

CREATE OR REPLACE FUNCTION organization.fn_action_variable_set(p_organization_id text, p_registry text, p_key text, p_value jsonb)
RETURNS void LANGUAGE sql AS $$
    INSERT INTO organization.action_variables(organization_id, registry, key, value)
    VALUES (p_organization_id, p_registry, p_key, p_value)
    ON CONFLICT (organization_id, registry, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
$$;

CREATE OR REPLACE FUNCTION organization.fn_action_variable_delete(p_organization_id text, p_registry text, p_key text)
RETURNS void LANGUAGE sql AS $$
    DELETE FROM organization.action_variables v
    WHERE v.organization_id = p_organization_id AND v.registry = p_registry AND v.key = p_key;
$$;

-- Adds only keys the tenant does not have; NULL when the tenant is missing or being deleted.
CREATE OR REPLACE FUNCTION organization.fn_action_variable_adopt(p_organization_id text, p_registry text, p_entries jsonb)
RETURNS TABLE(adopted integer) LANGUAGE plpgsql AS $$
DECLARE writable jsonb; inserted integer;
BEGIN
    SELECT checked.result INTO writable FROM organization.fn_deletion_writable(p_organization_id) checked;
    IF writable->>'writable' IS DISTINCT FROM 'true' THEN
        RETURN QUERY SELECT NULL::integer; RETURN;
    END IF;
    INSERT INTO organization.action_variables(organization_id, registry, key, value)
    SELECT p_organization_id, p_registry, entry.key, entry.value FROM jsonb_each(p_entries) entry
    ON CONFLICT (organization_id, registry, key) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    RETURN QUERY SELECT inserted;
END;
$$;

INSERT INTO organization.deletion_sql_scope(relation_name, tenant_column, delete_order)
VALUES ('organization.action_variables', 'organization_id', 2)
ON CONFLICT DO NOTHING;
UPDATE organization.deletion_sql_scope scope SET owner_column_type = format_type(attribute.atttypid, attribute.atttypmod)
FROM pg_attribute attribute WHERE scope.relation_name = 'organization.action_variables'
AND attribute.attrelid = to_regclass(scope.relation_name)
AND attribute.attname = scope.tenant_column AND attribute.attnum > 0 AND NOT attribute.attisdropped
AND scope.owner_column_type IS NULL;
SELECT organization.fn_deletion_refresh_guards();
--------------DOWN
DELETE FROM organization.deletion_sql_scope WHERE relation_name = 'organization.action_variables';
DROP FUNCTION IF EXISTS organization.fn_action_variable_adopt(text, text, jsonb);
DROP FUNCTION IF EXISTS organization.fn_action_variable_delete(text, text, text);
DROP FUNCTION IF EXISTS organization.fn_action_variable_set(text, text, text, jsonb);
DROP FUNCTION IF EXISTS organization.fn_action_variable_get(text, text, text);
DROP FUNCTION IF EXISTS organization.fn_action_variable_list(text, text);
DROP TABLE IF EXISTS organization.action_variables;
