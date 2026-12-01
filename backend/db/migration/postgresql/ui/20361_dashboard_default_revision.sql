--------------UP
-- A default-flag change is a dashboard change, so it raises the revision of
-- every dashboard whose flag moves. Rows are locked in id order first, the
-- same order the other dashboard writers use.
CREATE OR REPLACE FUNCTION ui.fn_dashboard_set_default(
    p_dashboard_id    INT,
    p_organization_id VARCHAR
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    PERFORM 1 FROM ui.dashboard
     WHERE organization_id = p_organization_id
       AND (is_default OR id = p_dashboard_id)
     ORDER BY id
       FOR UPDATE;
    UPDATE ui.dashboard SET is_default = FALSE, revision = revision + 1
     WHERE organization_id = p_organization_id AND is_default = TRUE
       AND id <> p_dashboard_id;
    UPDATE ui.dashboard
       SET is_default = TRUE,
           revision = revision + CASE WHEN is_default THEN 0 ELSE 1 END
     WHERE id = p_dashboard_id AND organization_id = p_organization_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_clear_default(p_organization_id VARCHAR)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    PERFORM 1 FROM ui.dashboard
     WHERE organization_id = p_organization_id AND is_default
     ORDER BY id
       FOR UPDATE;
    UPDATE ui.dashboard SET is_default = FALSE, revision = revision + 1
     WHERE organization_id = p_organization_id AND is_default = TRUE;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count;
END;
$$;
--------------DOWN
CREATE OR REPLACE FUNCTION ui.fn_dashboard_set_default(
    p_dashboard_id    INT,
    p_organization_id VARCHAR
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    UPDATE ui.dashboard SET is_default = FALSE
     WHERE organization_id = p_organization_id AND is_default = TRUE;
    UPDATE ui.dashboard SET is_default = TRUE
     WHERE id = p_dashboard_id AND organization_id = p_organization_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_clear_default(p_organization_id VARCHAR)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    UPDATE ui.dashboard SET is_default = FALSE
     WHERE organization_id = p_organization_id AND is_default = TRUE;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count;
END;
$$;
