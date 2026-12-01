--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: dashboards are created by fn_dashboard_add_scoped.
DROP FUNCTION IF EXISTS ui.fn_dashboard_add(VARCHAR, INT, VARCHAR);
DROP FUNCTION IF EXISTS ui.fn_dashboard_auto_populate(VARCHAR, INT);
--------------DOWN
-- from 6100_fn_dashboard_add_v2.sql
CREATE OR REPLACE FUNCTION ui.fn_dashboard_add(
    p_name VARCHAR(250),
    p_group_id INT DEFAULT NULL,
    p_dashboard_type VARCHAR(20) DEFAULT 'classic'
)
RETURNS INT
AS
$$
DECLARE
    r_id INT;
BEGIN
    INSERT INTO ui.dashboard (name, group_id, dashboard_type)
    VALUES (p_name, p_group_id, p_dashboard_type)
    RETURNING id INTO r_id;

    -- If this is a settings-backed dashboard type, create default settings
    IF p_dashboard_type IN ('analytics', 'overview', 'energy', 'environment', 'control', 'safety') THEN
        INSERT INTO ui.dashboard_settings (dashboard_id) VALUES (r_id);
    END IF;

    RETURN r_id;
END;
$$
LANGUAGE plpgsql;

-- from 6101_fn_dashboard_auto_populate.sql
CREATE OR REPLACE FUNCTION ui.fn_dashboard_auto_populate(
    p_dashboard_type VARCHAR(20),
    p_group_id INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
    v_devices JSONB;
BEGIN
    IF p_group_id IS NOT NULL THEN
        SELECT jsonb_agg(row_to_json(d))
        INTO v_devices
        FROM device.fn_groups_get(p_id := p_group_id) d;
    ELSE
        SELECT jsonb_agg(row_to_json(d))
        INTO v_devices
        FROM device.fn_groups_get(p_id := NULL) d;
    END IF;

    RETURN jsonb_build_object(
        'devices', COALESCE(v_devices, '[]'::jsonb),
        'dashboardType', p_dashboard_type,
        'groupId', p_group_id
    );
END;
$$;
