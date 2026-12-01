--------------UP
-- An older app image writes single audit rows without p_provider_support, and
-- the stored procedure bridge fills only NULL defaults. A NULL default keeps
-- that call working after an image-only rollback; the body already stores
-- NULL as false, so current callers get the same rows.
CREATE OR REPLACE FUNCTION logging.fn_audit_log_add(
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
    p_provider_support BOOLEAN DEFAULT NULL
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

--------------DOWN
CREATE OR REPLACE FUNCTION logging.fn_audit_log_add(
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
