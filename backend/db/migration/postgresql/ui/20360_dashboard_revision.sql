--------------UP
-- Optimistic concurrency for a dashboard and its cards, same shape as
-- organization.groups.revision. Every writer locks the dashboard row before
-- any item row and raises the revision once in that transaction, so a
-- conditional Item.SetAll can refuse a stale layout (FM002) instead of
-- overwriting a concurrent change. A constant default keeps the ADD COLUMN
-- metadata-only. Same-signature writers keep their OID via CREATE OR REPLACE;
-- functions whose signature or result changes are renamed, not dropped, so a
-- process started before this migration still resolves the name.
ALTER TABLE ui.dashboard
    ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_add_v3(
    p_dashboard      INT,
    p_kind           VARCHAR,
    p_device_id      INT     DEFAULT NULL,
    p_entity_sub_id  VARCHAR DEFAULT NULL,
    p_group_id       INT     DEFAULT NULL,
    p_location_id    INT     DEFAULT NULL,
    p_tag_id         INT     DEFAULT NULL,
    p_action_id      INT     DEFAULT NULL,
    p_widget_kind    VARCHAR DEFAULT NULL,
    p_widget_config  JSONB   DEFAULT NULL,
    p_order          INT     DEFAULT 0,
    p_size           VARCHAR DEFAULT '1x1',
    p_mobile_layout  JSONB   DEFAULT NULL,
    p_max_items      INT     DEFAULT 1000
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_id      INT;
    r_count   INT;
BEGIN
    PERFORM 1 FROM ui.dashboard WHERE id = p_dashboard FOR UPDATE;

    SELECT COUNT(*) INTO r_count
      FROM ui.dashboard_item
     WHERE dashboard = p_dashboard;

    IF r_count + 1 > p_max_items THEN
        RAISE EXCEPTION 'dashboard item budget exceeded: % items, max %',
            r_count, p_max_items
            USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO ui.dashboard_item (
        dashboard, kind, "order", size, mobile_layout,
        device_id, entity_sub_id, group_id, location_id, tag_id, action_id,
        widget_kind, widget_config
    ) VALUES (
        p_dashboard, p_kind, p_order, COALESCE(p_size, '1x1'), p_mobile_layout,
        p_device_id, p_entity_sub_id, p_group_id, p_location_id, p_tag_id, p_action_id,
        p_widget_kind, p_widget_config
    )
    RETURNING id INTO r_id;

    UPDATE ui.dashboard SET revision = revision + 1 WHERE id = p_dashboard;
    RETURN r_id;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_update_v3(
    p_dashboard          INT,
    p_item_id            INT,
    p_size               VARCHAR DEFAULT NULL,
    p_entity_sub_id      VARCHAR DEFAULT NULL,
    p_widget_config      JSONB   DEFAULT NULL,
    p_order              INT     DEFAULT NULL,
    p_mobile_layout      JSONB   DEFAULT NULL,
    p_clear_mobile_layout BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    PERFORM 1 FROM ui.dashboard WHERE id = p_dashboard FOR UPDATE;

    UPDATE ui.dashboard_item SET
        size          = COALESCE(p_size, size),
        "order"       = COALESCE(p_order, "order"),
        entity_sub_id = COALESCE(p_entity_sub_id, entity_sub_id),
        widget_config = COALESCE(p_widget_config, widget_config),
        mobile_layout = CASE
            WHEN p_clear_mobile_layout THEN NULL
            WHEN p_mobile_layout IS NOT NULL THEN p_mobile_layout
            ELSE mobile_layout
        END
    WHERE dashboard = p_dashboard AND id = p_item_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;

    IF r_count > 0 THEN
        UPDATE ui.dashboard SET revision = revision + 1 WHERE id = p_dashboard;
    END IF;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_remove_v3(
    p_dashboard INT,
    p_item_id   INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    PERFORM 1 FROM ui.dashboard WHERE id = p_dashboard FOR UPDATE;

    DELETE FROM ui.dashboard_item
     WHERE dashboard = p_dashboard AND id = p_item_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;

    IF r_count > 0 THEN
        UPDATE ui.dashboard SET revision = revision + 1 WHERE id = p_dashboard;
    END IF;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_reorder_v3(
    p_dashboard INT,
    p_item_ids  INT[]
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT := 0;
    i INT;
BEGIN
    PERFORM 1 FROM ui.dashboard WHERE id = p_dashboard FOR UPDATE;

    FOR i IN 1 .. COALESCE(array_length(p_item_ids, 1), 0) LOOP
        UPDATE ui.dashboard_item
           SET "order" = i - 1
         WHERE dashboard = p_dashboard AND id = p_item_ids[i];
        IF FOUND THEN r_count := r_count + 1; END IF;
    END LOOP;

    IF r_count > 0 THEN
        UPDATE ui.dashboard SET revision = revision + 1 WHERE id = p_dashboard;
    END IF;
    RETURN r_count;
END;
$$;

-- The old body stays for DOWN.
ALTER FUNCTION ui.fn_dashboard_item_set_all(INT, JSONB)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_dashboard_item_set_all_v20021;

CREATE FUNCTION ui.fn_dashboard_item_set_all(
    p_dashboard         INT,
    p_items             JSONB,
    p_expected_revision BIGINT DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_count    INT := 0;
    r_revision BIGINT;
    item       JSONB;
BEGIN
    -- Read-committed FOR UPDATE returns the newest committed revision.
    SELECT d.revision INTO r_revision
      FROM ui.dashboard d
     WHERE d.id = p_dashboard
       FOR UPDATE;

    IF p_expected_revision IS NOT NULL
       AND p_expected_revision IS DISTINCT FROM r_revision THEN
        RAISE EXCEPTION 'dashboard % revision mismatch: expected %, current %',
            p_dashboard, p_expected_revision, r_revision
            USING ERRCODE = 'FM002';
    END IF;

    DELETE FROM ui.dashboard_item WHERE dashboard = p_dashboard;

    FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
        INSERT INTO ui.dashboard_item (
            dashboard, kind, "order", size, mobile_layout,
            device_id, entity_sub_id, group_id, location_id, tag_id, action_id,
            widget_kind, widget_config,
            grid_x, grid_y, grid_w, grid_h
        ) VALUES (
            p_dashboard,
            item->>'kind',
            COALESCE((item->>'order')::INT, r_count),
            COALESCE(item->>'size', '1x1'),
            NULLIF(item->'mobileLayout', 'null'::jsonb),
            (item->>'deviceId')::INT,
            item->>'entitySubId',
            (item->>'groupId')::INT,
            (item->>'locationId')::INT,
            (item->>'tagId')::INT,
            (item->>'actionId')::INT,
            item->>'widgetKind',
            NULLIF(item->'widgetConfig', 'null'::jsonb),
            (item->>'gridX')::INT,
            (item->>'gridY')::INT,
            (item->>'gridW')::INT,
            (item->>'gridH')::INT
        );
        r_count := r_count + 1;
    END LOOP;

    UPDATE ui.dashboard SET revision = revision + 1 WHERE id = p_dashboard;
    RETURN r_count;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_update(
    p_id              INTEGER,
    p_organization_id VARCHAR,
    p_name            VARCHAR(250) DEFAULT NULL,
    p_dashboard_type  VARCHAR(20)  DEFAULT NULL,
    p_location_id     INTEGER      DEFAULT NULL,
    p_group_id        INTEGER      DEFAULT NULL,
    p_tag_id          INTEGER      DEFAULT NULL,
    p_clear_scope     BOOLEAN      DEFAULT FALSE
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM ui.fn_dashboard_assert_scope_valid(
        p_organization_id, p_location_id, p_group_id, p_tag_id
    );

    UPDATE ui.dashboard SET
        name = COALESCE(p_name, name),
        dashboard_type = COALESCE(p_dashboard_type, dashboard_type),
        location_id = CASE
            WHEN p_clear_scope THEN p_location_id
            ELSE COALESCE(p_location_id, location_id)
        END,
        group_id = CASE
            WHEN p_clear_scope THEN p_group_id
            ELSE COALESCE(p_group_id, group_id)
        END,
        tag_id = CASE
            WHEN p_clear_scope THEN p_tag_id
            ELSE COALESCE(p_tag_id, tag_id)
        END,
        updated = CURRENT_TIMESTAMP,
        revision = revision + 1
    WHERE id = p_id AND organization_id = p_organization_id;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_reassign_device_ownership(
    p_organization_id VARCHAR,
    p_retained_device_id INTEGER,
    p_temporary_device_id INTEGER
)
RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
    IF p_retained_device_id = p_temporary_device_id THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE organization_id = p_organization_id
           AND id = p_retained_device_id
    ) THEN
        RAISE EXCEPTION 'retained device does not exist in organization'
            USING ERRCODE = '23503', DETAIL = 'device';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE organization_id = p_organization_id
           AND id = p_temporary_device_id
    ) THEN
        RAISE EXCEPTION 'temporary device does not exist in organization'
            USING ERRCODE = '23503', DETAIL = 'device';
    END IF;

    -- Dashboards first and in id order, the same lock order as item writers.
    PERFORM 1 FROM ui.dashboard dashboard
     WHERE dashboard.organization_id = p_organization_id
       AND dashboard.id IN (
           SELECT item.dashboard FROM ui.dashboard_item item
            WHERE item.device_id = p_temporary_device_id
       )
     ORDER BY dashboard.id
       FOR UPDATE;

    UPDATE ui.dashboard dashboard
       SET revision = dashboard.revision + 1
     WHERE dashboard.organization_id = p_organization_id
       AND dashboard.id IN (
           SELECT item.dashboard FROM ui.dashboard_item item
            WHERE item.device_id = p_temporary_device_id
       );

    UPDATE ui.dashboard_item item
       SET device_id = p_retained_device_id
      FROM ui.dashboard dashboard
     WHERE item.dashboard = dashboard.id
       AND dashboard.organization_id = p_organization_id
       AND item.device_id = p_temporary_device_id;

    -- Existing retained references win when both rows describe one reference.
    DELETE FROM ui.dashboard_device_ref temporary
     WHERE temporary.organization_id = p_organization_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM ui.dashboard_device_ref retained
            WHERE retained.organization_id = p_organization_id
              AND retained.dashboard_id = temporary.dashboard_id
              AND retained.role = temporary.role
              AND retained.device_id = p_retained_device_id
              AND retained.channel IS NOT DISTINCT FROM temporary.channel
       );

    UPDATE ui.dashboard_device_ref
       SET device_id = p_retained_device_id
     WHERE organization_id = p_organization_id
       AND device_id = p_temporary_device_id;

    DELETE FROM ui.report_template_device_ref temporary
     WHERE temporary.organization_id = p_organization_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM ui.report_template_device_ref retained
            WHERE retained.organization_id = p_organization_id
              AND retained.template_id = temporary.template_id
              AND retained.selector = temporary.selector
              AND retained.device_id = p_retained_device_id
       );

    UPDATE ui.report_template_device_ref
       SET device_id = p_retained_device_id
     WHERE organization_id = p_organization_id
       AND device_id = p_temporary_device_id;
END;
$$;

-- The old body stays for DOWN.
ALTER FUNCTION ui.fn_dashboard_fetch_v2(VARCHAR, VARCHAR)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_dashboard_fetch_v2_v20032;

CREATE FUNCTION ui.fn_dashboard_fetch_v2(
    p_organization_id VARCHAR,
    p_user_id         VARCHAR DEFAULT NULL
)
RETURNS TABLE (
    id              INT,
    name            VARCHAR(300),
    group_id        INT,
    location_id     INT,
    tag_id          INT,
    dashboard_type  VARCHAR(20),
    organization_id VARCHAR(120),
    owner_user_id   VARCHAR(120),
    is_default      BOOLEAN,
    is_pinned       BOOLEAN,
    display_order   INTEGER,
    created         TIMESTAMPTZ,
    updated         TIMESTAMPTZ,
    revision        BIGINT,
    settings        JSONB,
    items           JSONB
)
LANGUAGE sql
AS $$
    SELECT
        d.id, d.name, d.group_id, d.location_id, d.tag_id,
        d.dashboard_type, d.organization_id, d.owner_user_id, d.is_default,
        EXISTS (
            SELECT 1 FROM ui.dashboard_pin p
             WHERE p.dashboard_id = d.id AND p.user_id = p_user_id
        ) AS is_pinned,
        ord.display_order,
        d.created, d.updated, d.revision,
        COALESCE(
            (SELECT to_jsonb(s) - 'id' - 'dashboard_id' - 'created' - 'updated'
               FROM ui.dashboard_settings s
              WHERE s.dashboard_id = d.id LIMIT 1),
            '{}'::jsonb
        ) AS settings,
        COALESCE(
            (SELECT jsonb_agg(
                jsonb_build_object(
                    'id', di.id,
                    'kind', di.kind,
                    'deviceId', di.device_id,
                    'entitySubId', di.entity_sub_id,
                    'groupId', di.group_id,
                    'locationId', di.location_id,
                    'tagId', di.tag_id,
                    'actionId', di.action_id,
                    'widgetKind', di.widget_kind,
                    'widgetConfig', di.widget_config,
                    'order', di."order",
                    'size', COALESCE(di.size, '1x1'),
                    'mobileLayout', di.mobile_layout,
                    'gridX', di.grid_x,
                    'gridY', di.grid_y,
                    'gridW', di.grid_w,
                    'gridH', di.grid_h
                ) ORDER BY di."order", di.id
             ) FROM ui.dashboard_item di WHERE di.dashboard = d.id),
            '[]'::jsonb
        ) AS items
    FROM ui.dashboard d
    LEFT JOIN ui.dashboard_order_user ord
           ON ord.dashboard_id = d.id
          AND ord.user_id = p_user_id
    WHERE d.organization_id = p_organization_id
    ORDER BY ord.display_order NULLS LAST, d.id;
$$;

--------------DOWN
-- Restores the preceding definitions; only the revision numbers are lost.
CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_add_v3(
    p_dashboard      INT,
    p_kind           VARCHAR,
    p_device_id      INT     DEFAULT NULL,
    p_entity_sub_id  VARCHAR DEFAULT NULL,
    p_group_id       INT     DEFAULT NULL,
    p_location_id    INT     DEFAULT NULL,
    p_tag_id         INT     DEFAULT NULL,
    p_action_id      INT     DEFAULT NULL,
    p_widget_kind    VARCHAR DEFAULT NULL,
    p_widget_config  JSONB   DEFAULT NULL,
    p_order          INT     DEFAULT 0,
    p_size           VARCHAR DEFAULT '1x1',
    p_mobile_layout  JSONB   DEFAULT NULL,
    p_max_items      INT     DEFAULT 1000
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_id      INT;
    r_count   INT;
BEGIN
    PERFORM 1 FROM ui.dashboard WHERE id = p_dashboard FOR UPDATE;

    SELECT COUNT(*) INTO r_count
      FROM ui.dashboard_item
     WHERE dashboard = p_dashboard;

    IF r_count + 1 > p_max_items THEN
        RAISE EXCEPTION 'dashboard item budget exceeded: % items, max %',
            r_count, p_max_items
            USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO ui.dashboard_item (
        dashboard, kind, "order", size, mobile_layout,
        device_id, entity_sub_id, group_id, location_id, tag_id, action_id,
        widget_kind, widget_config
    ) VALUES (
        p_dashboard, p_kind, p_order, COALESCE(p_size, '1x1'), p_mobile_layout,
        p_device_id, p_entity_sub_id, p_group_id, p_location_id, p_tag_id, p_action_id,
        p_widget_kind, p_widget_config
    )
    RETURNING id INTO r_id;
    RETURN r_id;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_update_v3(
    p_dashboard          INT,
    p_item_id            INT,
    p_size               VARCHAR DEFAULT NULL,
    p_entity_sub_id      VARCHAR DEFAULT NULL,
    p_widget_config      JSONB   DEFAULT NULL,
    p_order              INT     DEFAULT NULL,
    p_mobile_layout      JSONB   DEFAULT NULL,
    p_clear_mobile_layout BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    UPDATE ui.dashboard_item SET
        size          = COALESCE(p_size, size),
        "order"       = COALESCE(p_order, "order"),
        entity_sub_id = COALESCE(p_entity_sub_id, entity_sub_id),
        widget_config = COALESCE(p_widget_config, widget_config),
        mobile_layout = CASE
            WHEN p_clear_mobile_layout THEN NULL
            WHEN p_mobile_layout IS NOT NULL THEN p_mobile_layout
            ELSE mobile_layout
        END
    WHERE dashboard = p_dashboard AND id = p_item_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_remove_v3(
    p_dashboard INT,
    p_item_id   INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT;
BEGIN
    DELETE FROM ui.dashboard_item
     WHERE dashboard = p_dashboard AND id = p_item_id;
    GET DIAGNOSTICS r_count = ROW_COUNT;
    RETURN r_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_item_reorder_v3(
    p_dashboard INT,
    p_item_ids  INT[]
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    r_count INT := 0;
    i INT;
BEGIN
    FOR i IN 1 .. COALESCE(array_length(p_item_ids, 1), 0) LOOP
        UPDATE ui.dashboard_item
           SET "order" = i - 1
         WHERE dashboard = p_dashboard AND id = p_item_ids[i];
        IF FOUND THEN r_count := r_count + 1; END IF;
    END LOOP;
    RETURN r_count;
END;
$$;

DROP FUNCTION IF EXISTS ui.fn_dashboard_item_set_all(INT, JSONB, BIGINT);
ALTER FUNCTION ui.fn_dashboard_item_set_all_v20021(INT, JSONB)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_dashboard_item_set_all;

CREATE OR REPLACE FUNCTION ui.fn_dashboard_update(
    p_id              INTEGER,
    p_organization_id VARCHAR,
    p_name            VARCHAR(250) DEFAULT NULL,
    p_dashboard_type  VARCHAR(20)  DEFAULT NULL,
    p_location_id     INTEGER      DEFAULT NULL,
    p_group_id        INTEGER      DEFAULT NULL,
    p_tag_id          INTEGER      DEFAULT NULL,
    p_clear_scope     BOOLEAN      DEFAULT FALSE
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM ui.fn_dashboard_assert_scope_valid(
        p_organization_id, p_location_id, p_group_id, p_tag_id
    );

    UPDATE ui.dashboard SET
        name = COALESCE(p_name, name),
        dashboard_type = COALESCE(p_dashboard_type, dashboard_type),
        location_id = CASE
            WHEN p_clear_scope THEN p_location_id
            ELSE COALESCE(p_location_id, location_id)
        END,
        group_id = CASE
            WHEN p_clear_scope THEN p_group_id
            ELSE COALESCE(p_group_id, group_id)
        END,
        tag_id = CASE
            WHEN p_clear_scope THEN p_tag_id
            ELSE COALESCE(p_tag_id, tag_id)
        END,
        updated = CURRENT_TIMESTAMP
    WHERE id = p_id AND organization_id = p_organization_id;
END;
$$;

CREATE OR REPLACE FUNCTION ui.fn_reassign_device_ownership(
    p_organization_id VARCHAR,
    p_retained_device_id INTEGER,
    p_temporary_device_id INTEGER
)
RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
    IF p_retained_device_id = p_temporary_device_id THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE organization_id = p_organization_id
           AND id = p_retained_device_id
    ) THEN
        RAISE EXCEPTION 'retained device does not exist in organization'
            USING ERRCODE = '23503', DETAIL = 'device';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE organization_id = p_organization_id
           AND id = p_temporary_device_id
    ) THEN
        RAISE EXCEPTION 'temporary device does not exist in organization'
            USING ERRCODE = '23503', DETAIL = 'device';
    END IF;

    UPDATE ui.dashboard_item item
       SET device_id = p_retained_device_id
      FROM ui.dashboard dashboard
     WHERE item.dashboard = dashboard.id
       AND dashboard.organization_id = p_organization_id
       AND item.device_id = p_temporary_device_id;

    -- Existing retained references win when both rows describe one reference.
    DELETE FROM ui.dashboard_device_ref temporary
     WHERE temporary.organization_id = p_organization_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM ui.dashboard_device_ref retained
            WHERE retained.organization_id = p_organization_id
              AND retained.dashboard_id = temporary.dashboard_id
              AND retained.role = temporary.role
              AND retained.device_id = p_retained_device_id
              AND retained.channel IS NOT DISTINCT FROM temporary.channel
       );

    UPDATE ui.dashboard_device_ref
       SET device_id = p_retained_device_id
     WHERE organization_id = p_organization_id
       AND device_id = p_temporary_device_id;

    DELETE FROM ui.report_template_device_ref temporary
     WHERE temporary.organization_id = p_organization_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM ui.report_template_device_ref retained
            WHERE retained.organization_id = p_organization_id
              AND retained.template_id = temporary.template_id
              AND retained.selector = temporary.selector
              AND retained.device_id = p_retained_device_id
       );

    UPDATE ui.report_template_device_ref
       SET device_id = p_retained_device_id
     WHERE organization_id = p_organization_id
       AND device_id = p_temporary_device_id;
END;
$$;

DROP FUNCTION IF EXISTS ui.fn_dashboard_fetch_v2(VARCHAR, VARCHAR);
ALTER FUNCTION ui.fn_dashboard_fetch_v2_v20032(VARCHAR, VARCHAR)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_dashboard_fetch_v2;

ALTER TABLE ui.dashboard DROP COLUMN IF EXISTS revision;
