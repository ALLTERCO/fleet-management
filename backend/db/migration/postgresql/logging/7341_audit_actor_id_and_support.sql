--------------UP
-- The audit read returns who acted by stable id, not only by name: a login
-- name can be renamed or reused. provider_support marks a row made by a
-- platform admin, recorded when the action happens, so a client sees support
-- access even after that account's role changes. A constant default adds the
-- column without rewriting the table.
ALTER TABLE logging.audit_log
    ADD COLUMN IF NOT EXISTS provider_support BOOLEAN NOT NULL DEFAULT FALSE;

-- add: one more optional param. Rebuilt on the 7339 body; dropped first so
-- the old signature does not stay beside this one.
DROP FUNCTION IF EXISTS logging.fn_audit_log_add(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, JSONB, BOOLEAN, TEXT, VARCHAR,
    TEXT[], TIMESTAMPTZ, VARCHAR, INT, INT[], VARCHAR, VARCHAR, VARCHAR
);
CREATE FUNCTION logging.fn_audit_log_add(
    p_event_type VARCHAR,
    p_username VARCHAR DEFAULT NULL,
    p_shelly_id VARCHAR DEFAULT NULL,
    p_method VARCHAR DEFAULT NULL,
    p_params JSONB DEFAULT NULL,
    p_success BOOLEAN DEFAULT TRUE,
    p_error_message TEXT DEFAULT NULL,
    p_ip_address VARCHAR DEFAULT NULL,
    p_shelly_ids TEXT[] DEFAULT NULL,
    p_ts TIMESTAMPTZ DEFAULT NULL,
    p_organization_id VARCHAR DEFAULT NULL,
    p_device_id INT DEFAULT NULL,
    p_device_ids INT[] DEFAULT NULL,
    p_actor_user_id VARCHAR DEFAULT NULL,
    p_agent_key_id VARCHAR DEFAULT NULL,
    p_correlation_id VARCHAR DEFAULT NULL,
    p_provider_support BOOLEAN DEFAULT FALSE
)
RETURNS INT
LANGUAGE sql
AS $$
    INSERT INTO logging.audit_log (
        ts, event_type, username, actor_user_id, device_id, device_ids,
        shelly_id, shelly_ids, method, params, success,
        error_message, ip_address, organization_id,
        agent_key_id, correlation_id, provider_support
    ) VALUES (
        COALESCE(p_ts, now()),
        p_event_type,
        p_username,
        p_actor_user_id,
        p_device_id,
        p_device_ids,
        p_shelly_id,
        COALESCE(
            p_shelly_ids,
            CASE WHEN p_shelly_id IS NULL THEN NULL ELSE ARRAY[p_shelly_id] END
        ),
        p_method,
        COALESCE(p_params, '{}'::JSONB),
        p_success,
        p_error_message,
        p_ip_address,
        p_organization_id,
        p_agent_key_id,
        p_correlation_id,
        COALESCE(p_provider_support, FALSE)
    )
    RETURNING id;
$$;

CREATE OR REPLACE FUNCTION logging.fn_audit_log_add_batch(p_entries JSONB)
RETURNS SETOF INTEGER
LANGUAGE sql
AS $$
    INSERT INTO logging.audit_log (
        ts, event_type, username, actor_user_id, device_id, device_ids,
        shelly_id, shelly_ids, method, params, success,
        error_message, ip_address, organization_id,
        agent_key_id, correlation_id, provider_support
    )
    SELECT
        COALESCE((e->>'ts')::TIMESTAMPTZ, now()),
        e->>'event_type',
        e->>'username',
        e->>'actor_user_id',
        (e->>'device_id')::INT,
        CASE
            WHEN e ? 'device_ids' AND jsonb_typeof(e->'device_ids') = 'array'
            THEN ARRAY(SELECT jsonb_array_elements_text(e->'device_ids')::INT)
            ELSE NULL
        END,
        e->>'shelly_id',
        CASE
            WHEN e ? 'shelly_ids' AND jsonb_typeof(e->'shelly_ids') = 'array'
            THEN ARRAY(SELECT jsonb_array_elements_text(e->'shelly_ids'))
            WHEN e->>'shelly_id' IS NULL THEN NULL
            ELSE ARRAY[e->>'shelly_id']
        END,
        e->>'method',
        COALESCE(NULLIF(e->'params', 'null'::JSONB), '{}'::JSONB),
        COALESCE((e->>'success')::BOOLEAN, TRUE),
        e->>'error_message',
        e->>'ip_address',
        e->>'organization_id',
        e->>'agent_key_id',
        e->>'correlation_id',
        COALESCE((e->>'provider_support')::BOOLEAN, FALSE)
      FROM jsonb_array_elements(p_entries) e
    RETURNING id;
$$;

-- query: return type changes, so it is dropped first. Rebuilt on the 7339 body.
DROP FUNCTION IF EXISTS logging.fn_audit_log_query(
    VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], VARCHAR, VARCHAR, INT, INT,
    VARCHAR, VARCHAR
);
CREATE FUNCTION logging.fn_audit_log_query(
    p_organization_id VARCHAR DEFAULT NULL,
    p_from TIMESTAMPTZ DEFAULT NULL,
    p_to TIMESTAMPTZ DEFAULT NULL,
    p_event_types TEXT[] DEFAULT NULL,
    p_username VARCHAR DEFAULT NULL,
    p_shelly_id VARCHAR DEFAULT NULL,
    p_limit INT DEFAULT 10000,
    p_offset INT DEFAULT 0,
    p_agent_key_id VARCHAR DEFAULT NULL,
    p_correlation_id VARCHAR DEFAULT NULL
)
RETURNS TABLE (
    id INT,
    ts TIMESTAMPTZ,
    event_type VARCHAR,
    username VARCHAR,
    device_id INT,
    device_ids INT[],
    shelly_id VARCHAR,
    shelly_ids TEXT[],
    method VARCHAR,
    params JSONB,
    success BOOLEAN,
    error_message TEXT,
    ip_address VARCHAR,
    organization_id VARCHAR,
    agent_key_id VARCHAR,
    correlation_id VARCHAR,
    actor_user_id VARCHAR,
    provider_support BOOLEAN
)
LANGUAGE sql
STABLE
AS $$
    SELECT a.id, a.ts, a.event_type, a.username, a.device_id, a.device_ids,
           a.shelly_id, a.shelly_ids, a.method, a.params, a.success,
           a.error_message, a.ip_address, a.organization_id,
           a.agent_key_id, a.correlation_id, a.actor_user_id, a.provider_support
      FROM logging.audit_log a
     WHERE (p_organization_id IS NULL
            OR a.organization_id = p_organization_id)
       AND (p_from IS NULL OR a.ts >= p_from)
       AND (p_to IS NULL OR a.ts <= p_to)
       AND (p_event_types IS NULL OR a.event_type = ANY(p_event_types))
       AND (p_username IS NULL OR a.username = p_username)
       AND (p_agent_key_id IS NULL OR a.agent_key_id = p_agent_key_id)
       AND (p_correlation_id IS NULL OR a.correlation_id = p_correlation_id)
       AND (
           p_shelly_id IS NULL
           OR a.device_id = (
               SELECT d.id FROM device.list d
                WHERE d.external_id = p_shelly_id
                  AND (
                      p_organization_id IS NULL
                      OR d.organization_id = p_organization_id
                  )
                LIMIT 1
           )
           OR a.device_ids && ARRAY(
               SELECT d.id FROM device.list d
                WHERE d.external_id = p_shelly_id
                  AND (
                      p_organization_id IS NULL
                      OR d.organization_id = p_organization_id
                  )
           )
           OR a.shelly_id = p_shelly_id
           OR p_shelly_id = ANY(a.shelly_ids)
       )
     ORDER BY a.ts DESC, a.id DESC
     LIMIT p_limit OFFSET p_offset;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS logging.fn_audit_log_query(
    VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], VARCHAR, VARCHAR, INT, INT,
    VARCHAR, VARCHAR
);
CREATE FUNCTION logging.fn_audit_log_query(
    p_organization_id VARCHAR DEFAULT NULL,
    p_from TIMESTAMPTZ DEFAULT NULL,
    p_to TIMESTAMPTZ DEFAULT NULL,
    p_event_types TEXT[] DEFAULT NULL,
    p_username VARCHAR DEFAULT NULL,
    p_shelly_id VARCHAR DEFAULT NULL,
    p_limit INT DEFAULT 10000,
    p_offset INT DEFAULT 0,
    p_agent_key_id VARCHAR DEFAULT NULL,
    p_correlation_id VARCHAR DEFAULT NULL
)
RETURNS TABLE (
    id INT,
    ts TIMESTAMPTZ,
    event_type VARCHAR,
    username VARCHAR,
    device_id INT,
    device_ids INT[],
    shelly_id VARCHAR,
    shelly_ids TEXT[],
    method VARCHAR,
    params JSONB,
    success BOOLEAN,
    error_message TEXT,
    ip_address VARCHAR,
    organization_id VARCHAR,
    agent_key_id VARCHAR,
    correlation_id VARCHAR
)
LANGUAGE sql
STABLE
AS $$
    SELECT a.id, a.ts, a.event_type, a.username, a.device_id, a.device_ids,
           a.shelly_id, a.shelly_ids, a.method, a.params, a.success,
           a.error_message, a.ip_address, a.organization_id,
           a.agent_key_id, a.correlation_id
      FROM logging.audit_log a
     WHERE (p_organization_id IS NULL
            OR a.organization_id = p_organization_id)
       AND (p_from IS NULL OR a.ts >= p_from)
       AND (p_to IS NULL OR a.ts <= p_to)
       AND (p_event_types IS NULL OR a.event_type = ANY(p_event_types))
       AND (p_username IS NULL OR a.username = p_username)
       AND (p_agent_key_id IS NULL OR a.agent_key_id = p_agent_key_id)
       AND (p_correlation_id IS NULL OR a.correlation_id = p_correlation_id)
       AND (
           p_shelly_id IS NULL
           OR a.device_id = (
               SELECT d.id FROM device.list d
                WHERE d.external_id = p_shelly_id
                  AND (
                      p_organization_id IS NULL
                      OR d.organization_id = p_organization_id
                  )
                LIMIT 1
           )
           OR a.device_ids && ARRAY(
               SELECT d.id FROM device.list d
                WHERE d.external_id = p_shelly_id
                  AND (
                      p_organization_id IS NULL
                      OR d.organization_id = p_organization_id
                  )
           )
           OR a.shelly_id = p_shelly_id
           OR p_shelly_id = ANY(a.shelly_ids)
       )
     ORDER BY a.ts DESC, a.id DESC
     LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION logging.fn_audit_log_add_batch(p_entries JSONB)
RETURNS SETOF INTEGER
LANGUAGE sql
AS $$
    INSERT INTO logging.audit_log (
        ts, event_type, username, actor_user_id, device_id, device_ids,
        shelly_id, shelly_ids, method, params, success,
        error_message, ip_address, organization_id,
        agent_key_id, correlation_id
    )
    SELECT
        COALESCE((e->>'ts')::TIMESTAMPTZ, now()),
        e->>'event_type',
        e->>'username',
        e->>'actor_user_id',
        (e->>'device_id')::INT,
        CASE
            WHEN e ? 'device_ids' AND jsonb_typeof(e->'device_ids') = 'array'
            THEN ARRAY(SELECT jsonb_array_elements_text(e->'device_ids')::INT)
            ELSE NULL
        END,
        e->>'shelly_id',
        CASE
            WHEN e ? 'shelly_ids' AND jsonb_typeof(e->'shelly_ids') = 'array'
            THEN ARRAY(SELECT jsonb_array_elements_text(e->'shelly_ids'))
            WHEN e->>'shelly_id' IS NULL THEN NULL
            ELSE ARRAY[e->>'shelly_id']
        END,
        e->>'method',
        COALESCE(NULLIF(e->'params', 'null'::JSONB), '{}'::JSONB),
        COALESCE((e->>'success')::BOOLEAN, TRUE),
        e->>'error_message',
        e->>'ip_address',
        e->>'organization_id',
        e->>'agent_key_id',
        e->>'correlation_id'
      FROM jsonb_array_elements(p_entries) e
    RETURNING id;
$$;

DROP FUNCTION IF EXISTS logging.fn_audit_log_add(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, JSONB, BOOLEAN, TEXT, VARCHAR,
    TEXT[], TIMESTAMPTZ, VARCHAR, INT, INT[], VARCHAR, VARCHAR, VARCHAR, BOOLEAN
);
CREATE FUNCTION logging.fn_audit_log_add(
    p_event_type VARCHAR,
    p_username VARCHAR DEFAULT NULL,
    p_shelly_id VARCHAR DEFAULT NULL,
    p_method VARCHAR DEFAULT NULL,
    p_params JSONB DEFAULT NULL,
    p_success BOOLEAN DEFAULT TRUE,
    p_error_message TEXT DEFAULT NULL,
    p_ip_address VARCHAR DEFAULT NULL,
    p_shelly_ids TEXT[] DEFAULT NULL,
    p_ts TIMESTAMPTZ DEFAULT NULL,
    p_organization_id VARCHAR DEFAULT NULL,
    p_device_id INT DEFAULT NULL,
    p_device_ids INT[] DEFAULT NULL,
    p_actor_user_id VARCHAR DEFAULT NULL,
    p_agent_key_id VARCHAR DEFAULT NULL,
    p_correlation_id VARCHAR DEFAULT NULL
)
RETURNS INT
LANGUAGE sql
AS $$
    INSERT INTO logging.audit_log (
        ts, event_type, username, actor_user_id, device_id, device_ids,
        shelly_id, shelly_ids, method, params, success,
        error_message, ip_address, organization_id,
        agent_key_id, correlation_id
    ) VALUES (
        COALESCE(p_ts, now()),
        p_event_type,
        p_username,
        p_actor_user_id,
        p_device_id,
        p_device_ids,
        p_shelly_id,
        COALESCE(
            p_shelly_ids,
            CASE WHEN p_shelly_id IS NULL THEN NULL ELSE ARRAY[p_shelly_id] END
        ),
        p_method,
        COALESCE(p_params, '{}'::JSONB),
        p_success,
        p_error_message,
        p_ip_address,
        p_organization_id,
        p_agent_key_id,
        p_correlation_id
    )
    RETURNING id;
$$;

ALTER TABLE logging.audit_log DROP COLUMN IF EXISTS provider_support;
