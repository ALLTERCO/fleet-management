--------------UP
SET search_path TO public;
-- Arbitrate and look up open groups per organization so tenants never share a group.
DROP FUNCTION IF EXISTS notifications.fn_delivery_group_upsert_and_add_members(
    VARCHAR, INTEGER, BYTEA, JSONB, INTEGER, INTEGER[]
);
CREATE OR REPLACE FUNCTION notifications.fn_delivery_group_upsert_and_add_members(
    p_organization_id   VARCHAR,
    p_rule_id           INTEGER,
    p_group_key_hash    BYTEA,
    p_group_key         JSONB,
    p_alert_id          INTEGER,
    p_endpoint_ids      INTEGER[]
)
RETURNS TABLE (
    group_id         BIGINT,
    is_new_group     BOOLEAN,
    is_first_flush   BOOLEAN,
    member_count     INTEGER,
    last_notified_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_group_id         BIGINT;
    v_is_new           BOOLEAN := FALSE;
    v_is_first_flush   BOOLEAN := FALSE;
    v_state            TEXT;
    v_member_count     INTEGER;
    v_last_notified_at TIMESTAMPTZ;
BEGIN
    LOOP
        v_group_id := NULL;
        INSERT INTO notifications.delivery_group (
            organization_id, rule_id, group_key_hash, group_key
        )
        VALUES (
            p_organization_id, p_rule_id, p_group_key_hash, p_group_key
        )
        ON CONFLICT (organization_id, group_key_hash)
            WHERE state IN ('open','flushed')
            DO NOTHING
        RETURNING id, state, last_notified_at
        INTO v_group_id, v_state, v_last_notified_at;

        IF v_group_id IS NOT NULL THEN
            v_is_new := TRUE;
            v_is_first_flush := TRUE;
            EXIT;
        END IF;

        SELECT g.id, g.state, g.last_notified_at
        INTO v_group_id, v_state, v_last_notified_at
        FROM notifications.delivery_group g
        WHERE g.organization_id = p_organization_id
          AND g.group_key_hash = p_group_key_hash
          AND g.state IN ('open','flushed')
        FOR UPDATE;

        IF v_group_id IS NOT NULL THEN
            UPDATE notifications.delivery_group
            SET last_alert_at = NOW()
            WHERE id = v_group_id;
            v_is_first_flush := (v_state = 'open');
            EXIT;
        END IF;
    END LOOP;

    INSERT INTO notifications.delivery_group_member (group_id, alert_id, endpoint_id)
    SELECT v_group_id, p_alert_id, e.endpoint_id
    FROM unnest(p_endpoint_ids) AS e(endpoint_id)
    ON CONFLICT (group_id, alert_id, endpoint_id) DO NOTHING;

    SELECT COUNT(*)::INTEGER INTO v_member_count
    FROM notifications.delivery_group_member m
    WHERE m.group_id = v_group_id;

    UPDATE notifications.delivery_group
    SET member_count = v_member_count
    WHERE id = v_group_id;

    RETURN QUERY SELECT
        v_group_id, v_is_new, v_is_first_flush, v_member_count,
        v_last_notified_at;
END;
$$;

--------------DOWN
-- Restore the global-key upsert; needs the old unique index (see 20204 DOWN).
DROP FUNCTION IF EXISTS notifications.fn_delivery_group_upsert_and_add_members(
    VARCHAR, INTEGER, BYTEA, JSONB, INTEGER, INTEGER[]
);
CREATE OR REPLACE FUNCTION notifications.fn_delivery_group_upsert_and_add_members(
    p_organization_id   VARCHAR,
    p_rule_id           INTEGER,
    p_group_key_hash    BYTEA,
    p_group_key         JSONB,
    p_alert_id          INTEGER,
    p_endpoint_ids      INTEGER[]
)
RETURNS TABLE (
    group_id         BIGINT,
    is_new_group     BOOLEAN,
    is_first_flush   BOOLEAN,
    member_count     INTEGER,
    last_notified_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_group_id         BIGINT;
    v_is_new           BOOLEAN := FALSE;
    v_is_first_flush   BOOLEAN := FALSE;
    v_state            TEXT;
    v_member_count     INTEGER;
    v_last_notified_at TIMESTAMPTZ;
BEGIN
    LOOP
        v_group_id := NULL;
        INSERT INTO notifications.delivery_group (
            organization_id, rule_id, group_key_hash, group_key
        )
        VALUES (
            p_organization_id, p_rule_id, p_group_key_hash, p_group_key
        )
        ON CONFLICT (group_key_hash)
            WHERE state IN ('open','flushed')
            DO NOTHING
        RETURNING id, state, last_notified_at
        INTO v_group_id, v_state, v_last_notified_at;

        IF v_group_id IS NOT NULL THEN
            v_is_new := TRUE;
            v_is_first_flush := TRUE;
            EXIT;
        END IF;

        SELECT g.id, g.state, g.last_notified_at
        INTO v_group_id, v_state, v_last_notified_at
        FROM notifications.delivery_group g
        WHERE g.group_key_hash = p_group_key_hash
          AND g.state IN ('open','flushed')
        FOR UPDATE;

        IF v_group_id IS NOT NULL THEN
            UPDATE notifications.delivery_group
            SET last_alert_at = NOW()
            WHERE id = v_group_id;
            v_is_first_flush := (v_state = 'open');
            EXIT;
        END IF;
    END LOOP;

    INSERT INTO notifications.delivery_group_member (group_id, alert_id, endpoint_id)
    SELECT v_group_id, p_alert_id, e.endpoint_id
    FROM unnest(p_endpoint_ids) AS e(endpoint_id)
    ON CONFLICT (group_id, alert_id, endpoint_id) DO NOTHING;

    SELECT COUNT(*)::INTEGER INTO v_member_count
    FROM notifications.delivery_group_member m
    WHERE m.group_id = v_group_id;

    UPDATE notifications.delivery_group
    SET member_count = v_member_count
    WHERE id = v_group_id;

    RETURN QUERY SELECT
        v_group_id, v_is_new, v_is_first_flush, v_member_count,
        v_last_notified_at;
END;
$$;

