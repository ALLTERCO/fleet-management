--------------UP
SET search_path TO public;

-- The flush takes the organization from the group row, not from a member alert.
DROP FUNCTION IF EXISTS notifications.fn_delivery_group_flush_load(BIGINT);
CREATE FUNCTION notifications.fn_delivery_group_flush_load(
    p_group_id BIGINT
)
RETURNS TABLE (
    endpoint_id     INTEGER,
    alert_ids       INTEGER[],
    organization_id VARCHAR
)
LANGUAGE sql
AS $$
    SELECT
        m.endpoint_id,
        ARRAY_AGG(m.alert_id ORDER BY m.added_at ASC) AS alert_ids,
        g.organization_id
    FROM notifications.delivery_group_member m
    JOIN notifications.delivery_group g ON g.id = m.group_id
    WHERE m.group_id = p_group_id
    GROUP BY m.endpoint_id, g.organization_id;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS notifications.fn_delivery_group_flush_load(BIGINT);
CREATE FUNCTION notifications.fn_delivery_group_flush_load(
    p_group_id BIGINT
)
RETURNS TABLE (
    endpoint_id  INTEGER,
    alert_ids    INTEGER[]
)
LANGUAGE sql
AS $$
    SELECT
        m.endpoint_id,
        ARRAY_AGG(m.alert_id ORDER BY m.added_at ASC) AS alert_ids
    FROM notifications.delivery_group_member m
    WHERE m.group_id = p_group_id
    GROUP BY m.endpoint_id;
$$;
