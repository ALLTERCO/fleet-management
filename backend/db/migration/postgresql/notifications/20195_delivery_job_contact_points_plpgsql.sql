--------------UP
SET search_path TO public;

-- As a SQL function this fails on PostgreSQL 18 with "AfterTriggerSaveEvent()
-- called outside of query" when it inserts a job. PL/pgSQL RETURN QUERY runs
-- the whole statement first. Same signature, same rows.
CREATE OR REPLACE FUNCTION notifications.fn_delivery_job_create_for_contact_points(
    p_organization_id        VARCHAR,
    p_destination_group_ids  INTEGER[],
    p_channel_ids            INTEGER[],
    p_alert_id               INTEGER,
    p_inbox_item_id          INTEGER DEFAULT NULL
)
RETURNS TABLE (
    id          INTEGER,
    endpoint_id INTEGER,
    provider    VARCHAR
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
BEGIN
    RETURN QUERY
    WITH group_channels AS (
        SELECT DISTINCT c.id AS channel_id, c.provider
        FROM notifications.destination_groups dg
        JOIN notifications.destination_group_members m
          ON m.destination_group_id = dg.id
         AND m.member_type = 'channel'
         AND m.member_id ~ '^[0-9]+$'
        JOIN notifications.channels c
          ON c.id = m.member_id::INTEGER
         AND c.organization_id = p_organization_id
         AND c.enabled = TRUE
        WHERE dg.organization_id = p_organization_id
          AND dg.enabled = TRUE
          AND dg.id = ANY(COALESCE(p_destination_group_ids, ARRAY[]::INTEGER[]))
    ),
    direct_channels AS (
        SELECT DISTINCT c.id AS channel_id, c.provider
        FROM notifications.channels c
        WHERE c.organization_id = p_organization_id
          AND c.enabled = TRUE
          AND c.id = ANY(COALESCE(p_channel_ids, ARRAY[]::INTEGER[]))
    ),
    channels AS (
        SELECT
            channel_id,
            provider,
            FORMAT(
                'alert:%s:at:%s:inbox:%s:channel:%s',
                p_alert_id,
                (SELECT FLOOR(EXTRACT(EPOCH FROM ai.last_triggered_at) * 1000000)::BIGINT
                 FROM notifications.alert_instances ai WHERE ai.id = p_alert_id),
                COALESCE(p_inbox_item_id, 0),
                channel_id
            ) AS idempotency_key
        FROM (
            SELECT channel_id, provider FROM group_channels
            UNION
            SELECT channel_id, provider FROM direct_channels
        ) combined
    ),
    inserted AS (
        INSERT INTO notifications.delivery_jobs (
            organization_id, alert_id, inbox_item_id, endpoint_id, state,
            idempotency_key
        )
        SELECT
            p_organization_id,
            p_alert_id,
            p_inbox_item_id,
            ch.channel_id,
            'queued',
            ch.idempotency_key
        FROM channels ch
        ON CONFLICT (organization_id, idempotency_key)
            WHERE idempotency_key IS NOT NULL
            DO NOTHING
        RETURNING id, endpoint_id, idempotency_key
    )
    SELECT i.id, i.endpoint_id, ch.provider
    FROM inserted i
    JOIN channels ch ON ch.idempotency_key = i.idempotency_key
    UNION ALL
    SELECT j.id, j.endpoint_id, ch.provider
    FROM channels ch
    JOIN notifications.delivery_jobs j
      ON j.organization_id = p_organization_id
     AND j.idempotency_key = ch.idempotency_key
    WHERE NOT EXISTS (
        SELECT 1 FROM inserted i WHERE i.id = j.id
    );
END;
$$;

--------------DOWN
SET search_path TO public;

CREATE OR REPLACE FUNCTION notifications.fn_delivery_job_create_for_contact_points(
    p_organization_id        VARCHAR,
    p_destination_group_ids  INTEGER[],
    p_channel_ids            INTEGER[],
    p_alert_id               INTEGER,
    p_inbox_item_id          INTEGER DEFAULT NULL
)
RETURNS TABLE (
    id          INTEGER,
    endpoint_id INTEGER,
    provider    VARCHAR
)
LANGUAGE sql
AS $$
WITH group_channels AS (
        SELECT DISTINCT c.id AS channel_id, c.provider
        FROM notifications.destination_groups dg
        JOIN notifications.destination_group_members m
          ON m.destination_group_id = dg.id
         AND m.member_type = 'channel'
         AND m.member_id ~ '^[0-9]+$'
        JOIN notifications.channels c
          ON c.id = m.member_id::INTEGER
         AND c.organization_id = p_organization_id
         AND c.enabled = TRUE
        WHERE dg.organization_id = p_organization_id
          AND dg.enabled = TRUE
          AND dg.id = ANY(COALESCE(p_destination_group_ids, ARRAY[]::INTEGER[]))
    ),
    direct_channels AS (
        SELECT DISTINCT c.id AS channel_id, c.provider
        FROM notifications.channels c
        WHERE c.organization_id = p_organization_id
          AND c.enabled = TRUE
          AND c.id = ANY(COALESCE(p_channel_ids, ARRAY[]::INTEGER[]))
    ),
    channels AS (
        SELECT
            channel_id,
            provider,
            FORMAT(
                'alert:%s:at:%s:inbox:%s:channel:%s',
                p_alert_id,
                (SELECT FLOOR(EXTRACT(EPOCH FROM ai.last_triggered_at) * 1000000)::BIGINT
                 FROM notifications.alert_instances ai WHERE ai.id = p_alert_id),
                COALESCE(p_inbox_item_id, 0),
                channel_id
            ) AS idempotency_key
        FROM (
            SELECT channel_id, provider FROM group_channels
            UNION
            SELECT channel_id, provider FROM direct_channels
        ) combined
    ),
    inserted AS (
        INSERT INTO notifications.delivery_jobs (
            organization_id, alert_id, inbox_item_id, endpoint_id, state,
            idempotency_key
        )
        SELECT
            p_organization_id,
            p_alert_id,
            p_inbox_item_id,
            ch.channel_id,
            'queued',
            ch.idempotency_key
        FROM channels ch
        ON CONFLICT (organization_id, idempotency_key)
            WHERE idempotency_key IS NOT NULL
            DO NOTHING
        RETURNING id, endpoint_id, idempotency_key
    )
    SELECT i.id, i.endpoint_id, ch.provider
    FROM inserted i
    JOIN channels ch ON ch.idempotency_key = i.idempotency_key
    UNION ALL
    SELECT j.id, j.endpoint_id, ch.provider
    FROM channels ch
    JOIN notifications.delivery_jobs j
      ON j.organization_id = p_organization_id
     AND j.idempotency_key = ch.idempotency_key
    WHERE NOT EXISTS (
        SELECT 1 FROM inserted i WHERE i.id = j.id
    );
$$;
