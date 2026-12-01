--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: these functions were never wired to the backend.
DROP FUNCTION IF EXISTS notifications.fn_alert_subject_id_public(VARCHAR, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS notifications.fn_email_asset_org_size(VARCHAR);
DROP FUNCTION IF EXISTS notifications.fn_maintenance_window_create(
    VARCHAR, VARCHAR, JSONB, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, VARCHAR, VARCHAR
);
DROP FUNCTION IF EXISTS notifications.fn_maintenance_window_list(VARCHAR, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS notifications.fn_maintenance_window_delete(VARCHAR, BIGINT);
DROP FUNCTION IF EXISTS notifications.fn_push_token_register(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS notifications.fn_push_token_revoke(VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS notifications.fn_push_token_list(VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS notifications.get_token(TEXT);
DROP FUNCTION IF EXISTS notifications.update_token(TEXT, TEXT);
--------------DOWN
-- from 7312_alert_entity_logical_identity.sql
CREATE OR REPLACE FUNCTION notifications.fn_alert_subject_id_public(
    p_subject_type VARCHAR,
    p_subject_id VARCHAR,
    p_external_id VARCHAR,
    p_entity_suffix VARCHAR
)
RETURNS VARCHAR
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN p_subject_type = 'device' AND p_external_id IS NOT NULL
            THEN p_external_id
        WHEN p_subject_type = 'entity' AND p_external_id IS NOT NULL
             AND p_entity_suffix IS NOT NULL
            THEN p_external_id || '_' || p_entity_suffix
        ELSE p_subject_id
    END;
$$;

-- from 6403_fn_email_asset_crud.sql
CREATE OR REPLACE FUNCTION notifications.fn_email_asset_org_size(
    p_organization_id VARCHAR
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_total BIGINT;
BEGIN
    SELECT COALESCE(SUM(size_bytes), 0) INTO v_total
    FROM notifications.email_assets
    WHERE organization_id = p_organization_id;
    RETURN v_total;
END;
$$;

-- from 6529_maintenance_windows.sql
CREATE OR REPLACE FUNCTION notifications.fn_maintenance_window_create(
    p_organization_id  VARCHAR,
    p_scope_type       VARCHAR,
    p_scope_ids        JSONB,
    p_starts_at        TIMESTAMPTZ,
    p_ends_at          TIMESTAMPTZ,
    p_recurrence_rule  TEXT,
    p_reason           VARCHAR,
    p_created_by       VARCHAR
)
RETURNS TABLE (
    id              BIGINT,
    organization_id VARCHAR,
    scope_type      VARCHAR,
    scope_ids       JSONB,
    starts_at       TIMESTAMPTZ,
    ends_at         TIMESTAMPTZ,
    recurrence_rule TEXT,
    reason          VARCHAR,
    created_by      VARCHAR,
    created_at      TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ
)
LANGUAGE sql
AS $$
    INSERT INTO notifications.maintenance_windows
        (organization_id, scope_type, scope_ids, starts_at, ends_at,
         recurrence_rule, reason, created_by)
    VALUES
        (p_organization_id, p_scope_type, COALESCE(p_scope_ids, '[]'::jsonb),
         p_starts_at, p_ends_at, p_recurrence_rule, p_reason, p_created_by)
    RETURNING
        id, organization_id, scope_type, scope_ids, starts_at, ends_at,
        recurrence_rule, reason, created_by, created_at, updated_at;
$$;

-- from 6529_maintenance_windows.sql
CREATE OR REPLACE FUNCTION notifications.fn_maintenance_window_list(
    p_organization_id  VARCHAR,
    p_active_at        TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
    id              BIGINT,
    organization_id VARCHAR,
    scope_type      VARCHAR,
    scope_ids       JSONB,
    starts_at       TIMESTAMPTZ,
    ends_at         TIMESTAMPTZ,
    recurrence_rule TEXT,
    reason          VARCHAR,
    created_by      VARCHAR,
    created_at      TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ
)
LANGUAGE sql
AS $$
    SELECT
        w.id, w.organization_id, w.scope_type, w.scope_ids, w.starts_at,
        w.ends_at, w.recurrence_rule, w.reason, w.created_by,
        w.created_at, w.updated_at
    FROM notifications.maintenance_windows w
    WHERE w.organization_id = p_organization_id
      AND (
          p_active_at IS NULL
          OR (
              -- Non-recurring: simple in-window check.
              (w.recurrence_rule IS NULL
               AND w.starts_at <= p_active_at
               AND w.ends_at > p_active_at)
              -- Recurring: window of first occurrence may be past, but
              -- recurrence might re-arm later. Filter at the app layer
              -- via expand_rrule(); SQL just returns rows that COULD be active.
              OR (w.recurrence_rule IS NOT NULL AND w.ends_at > p_active_at)
          )
      )
    ORDER BY w.starts_at ASC;
$$;

-- from 6529_maintenance_windows.sql
CREATE OR REPLACE FUNCTION notifications.fn_maintenance_window_delete(
    p_organization_id  VARCHAR,
    p_id               BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
AS $$
    WITH deleted AS (
        DELETE FROM notifications.maintenance_windows
         WHERE organization_id = p_organization_id AND id = p_id
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM deleted);
$$;

-- from 6602_push_token_no_cross_org.sql
CREATE OR REPLACE FUNCTION notifications.fn_push_token_register(
    p_organization_id VARCHAR,
    p_user_id         VARCHAR,
    p_platform        VARCHAR,
    p_token           VARCHAR,
    p_app_version     VARCHAR,
    p_env             VARCHAR
)
RETURNS TABLE (
    id              BIGINT,
    organization_id VARCHAR,
    user_id         VARCHAR,
    platform        VARCHAR,
    token           VARCHAR,
    app_version     VARCHAR,
    env             VARCHAR,
    registered_at   TIMESTAMPTZ,
    last_used_at    TIMESTAMPTZ,
    revoked_at      TIMESTAMPTZ
)
LANGUAGE sql
AS $$
    INSERT INTO notifications.push_tokens
        (organization_id, user_id, platform, token, app_version, env)
    VALUES
        (p_organization_id, p_user_id, p_platform, p_token,
         p_app_version, COALESCE(p_env, 'prod'))
    ON CONFLICT (platform, token)
    DO UPDATE SET user_id       = EXCLUDED.user_id,
                  app_version   = EXCLUDED.app_version,
                  env           = EXCLUDED.env,
                  revoked_at    = NULL,
                  registered_at = NOW()
    WHERE notifications.push_tokens.organization_id = EXCLUDED.organization_id
    RETURNING
        id, organization_id, user_id, platform, token, app_version, env,
        registered_at, last_used_at, revoked_at;
$$;

-- from 6533_push_tokens.sql
CREATE OR REPLACE FUNCTION notifications.fn_push_token_revoke(
    p_organization_id VARCHAR,
    p_token           VARCHAR
)
RETURNS BOOLEAN
LANGUAGE sql
AS $$
    WITH updated AS (
        UPDATE notifications.push_tokens
           SET revoked_at = NOW()
         WHERE organization_id = p_organization_id
           AND token = p_token
           AND revoked_at IS NULL
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM updated);
$$;

-- from 6533_push_tokens.sql
CREATE OR REPLACE FUNCTION notifications.fn_push_token_list(
    p_organization_id VARCHAR,
    p_user_id         VARCHAR
)
RETURNS TABLE (
    id              BIGINT,
    organization_id VARCHAR,
    user_id         VARCHAR,
    platform        VARCHAR,
    token           VARCHAR,
    app_version     VARCHAR,
    env             VARCHAR,
    registered_at   TIMESTAMPTZ,
    last_used_at    TIMESTAMPTZ,
    revoked_at      TIMESTAMPTZ
)
LANGUAGE sql
AS $$
    SELECT id, organization_id, user_id, platform, token, app_version,
           env, registered_at, last_used_at, revoked_at
      FROM notifications.push_tokens
     WHERE organization_id = p_organization_id
       AND user_id = p_user_id
       AND revoked_at IS NULL
     ORDER BY registered_at DESC;
$$;

-- from 6000_get_token.sql
CREATE OR REPLACE FUNCTION notifications.get_token(
    p_token TEXT
)
RETURNS TABLE (
    id       BIGINT,
    token    TEXT,
    created  TIMESTAMPTZ,
    updated  TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT id, token, created, updated
      FROM notifications.tokens
     WHERE token = p_token;
END;
$$;

-- from 6000_update_token.sql
CREATE OR REPLACE FUNCTION notifications.update_token(
    p_token     TEXT,
    p_new_token TEXT DEFAULT NULL
)
RETURNS TABLE (
    id       BIGINT,
    token    TEXT,
    created  TIMESTAMPTZ,
    updated  TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
BEGIN
    IF p_new_token IS NOT NULL THEN
        RETURN QUERY
        UPDATE notifications.tokens
           SET token   = p_new_token,
               updated = CURRENT_TIMESTAMP
         WHERE token = p_token
        RETURNING id, token, created, updated;
    ELSE
        RETURN QUERY
        UPDATE notifications.tokens
           SET updated = CURRENT_TIMESTAMP
         WHERE token = p_token
        RETURNING id, token, created, updated;
    END IF;
END;
$$;
