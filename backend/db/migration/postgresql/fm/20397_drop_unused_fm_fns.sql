--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: replaced by fn_list_logical_meters_at, fn_event_journal_read_scoped and fn_mcp_operation_settle_*.
DROP FUNCTION IF EXISTS fm.fn_list_logical_meters(VARCHAR, INT, INT);
DROP FUNCTION IF EXISTS fm.fn_event_journal_read(VARCHAR, BIGINT, VARCHAR[], VARCHAR[], INTEGER);
DROP FUNCTION IF EXISTS fm.fn_mcp_operation_succeed(UUID, VARCHAR, VARCHAR, CHAR(64), JSONB, BOOLEAN);
DROP FUNCTION IF EXISTS fm.fn_mcp_operation_fail(UUID, VARCHAR, VARCHAR, CHAR(64), VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS fm.fn_mcp_operation_mark_unknown(UUID, VARCHAR, VARCHAR, CHAR(64), VARCHAR);
DROP FUNCTION IF EXISTS fm.fn_scoped_automation_rows(UUID);
--------------DOWN
SET search_path TO public;
-- from 6924_fn_list_logical_meters.sql
CREATE OR REPLACE FUNCTION fm.fn_list_logical_meters(
    p_org VARCHAR(120),
    p_group_id INT DEFAULT NULL,
    p_location_id INT DEFAULT NULL
)
RETURNS TABLE (
    id               BIGINT,
    name             VARCHAR(128),
    utility_type     VARCHAR(16),
    role             VARCHAR(24),
    kind_id          TEXT,
    phase_mode       VARCHAR(24),
    aggregation_mode VARCHAR(16),
    parent_meter_id  BIGINT,
    group_id         INT,
    location_id      INT,
    cost_center      VARCHAR(120),
    virtual_formula  JSONB,
    points           JSONB
)
AS $$
    SELECT
        m.id,
        m.name,
        m.utility_type,
        m.role,
        m.kind_id,
        m.phase_mode,
        m.aggregation_mode,
        m.parent_meter_id,
        m.group_id,
        m.location_id,
        m.cost_center,
        m.virtual_formula,
        COALESCE(
            (
                SELECT jsonb_agg(jsonb_build_object(
                    'deviceId', p.device,
                    'componentKey', p.component_key,
                    'channel', p.channel,
                    'phase', p.phase,
                    'tag', p.tag,
                    'electricalDomain', p.electrical_domain,
                    'directionHint', p.direction_hint
                ) ORDER BY p.component_key, p.channel, p.phase)
                FROM fm.logical_meter_point p
                WHERE p.logical_meter_id = m.id
            ),
            '[]'::jsonb
        ) AS points
    FROM fm.logical_meter m
    WHERE m.organization_id = p_org
      AND (p_group_id IS NULL OR m.group_id = p_group_id)
      AND (p_location_id IS NULL OR m.location_id = p_location_id)
    ORDER BY m.name, m.id;
$$
LANGUAGE sql;

-- from 20096_event_journal.sql
CREATE OR REPLACE FUNCTION fm.fn_event_journal_read(
    p_organization_id VARCHAR,
    p_after_id BIGINT,
    p_device_ids VARCHAR[],
    p_job_ids VARCHAR[],
    p_limit INTEGER
)
RETURNS TABLE (
    rows JSONB,
    next_after_id BIGINT,
    highwater_id BIGINT,
    pruned_through_id BIGINT,
    first_available_id BIGINT
)
LANGUAGE sql STABLE
AS $$
    WITH state AS (
        SELECT coalesce(w.highwater_id, 0) AS highwater_id,
               coalesce(w.pruned_through_id, 0) AS pruned_through_id,
               coalesce(
                   (SELECT min(e.id)
                      FROM fm.event_journal AS e
                     WHERE e.organization_id = p_organization_id),
                   coalesce(w.highwater_id, 0) + 1
               ) AS first_available_id
          FROM (SELECT 1) AS anchor
          LEFT JOIN fm.event_journal_watermark AS w
            ON w.organization_id = p_organization_id
    ), page AS (
        SELECT e.*
          FROM fm.event_journal AS e
          CROSS JOIN state AS s
         WHERE e.organization_id = p_organization_id
           AND e.id > coalesce(p_after_id, 0)
           AND e.id <= s.highwater_id
           AND (p_device_ids IS NULL OR e.device_ids && p_device_ids)
           AND (p_job_ids IS NULL OR e.job_id = ANY(p_job_ids))
         ORDER BY e.id ASC
         LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)
    ), aggregate_page AS (
        SELECT coalesce(
                   jsonb_agg(
                       to_jsonb(page) || jsonb_build_object('id', page.id::TEXT)
                       ORDER BY id
                   ),
                   '[]'::JSONB
               ) AS rows,
               count(*) AS row_count,
               max(id) AS last_id
          FROM page
    )
    SELECT a.rows,
           CASE
               WHEN a.row_count = least(greatest(coalesce(p_limit, 100), 1), 200)
               THEN a.last_id
               ELSE s.highwater_id
           END AS next_after_id,
           s.highwater_id,
           s.pruned_through_id,
           s.first_available_id
      FROM aggregate_page AS a
      CROSS JOIN state AS s;
$$;

-- from 20092_mcp_operations.sql
CREATE FUNCTION fm.fn_mcp_operation_succeed(
    p_id                       UUID,
    p_organization_id          VARCHAR,
    p_principal_user_id         VARCHAR,
    p_credential_identity_hash CHAR(64),
    p_result                   JSONB,
    p_result_truncated         BOOLEAN
)
RETURNS TABLE (operation JSONB)
LANGUAGE sql
AS $$
    WITH updated AS (
        UPDATE fm.mcp_operation AS o
           SET status = 'succeeded',
               result = p_result,
               result_truncated = p_result_truncated,
               error_code = NULL,
               outcome_summary = NULL,
               finished_at = now(),
               updated_at = now(),
               expires_at = now() + make_interval(secs => o.retention_seconds)
         WHERE o.id = p_id
           AND o.organization_id = p_organization_id
           AND o.principal_user_id = p_principal_user_id
           AND o.credential_identity_hash = p_credential_identity_hash
           AND o.status = 'running'
        RETURNING o.*
    )
    SELECT fm.fn_mcp_operation_public(updated)
      FROM updated;
$$;

-- from 20092_mcp_operations.sql
CREATE FUNCTION fm.fn_mcp_operation_fail(
    p_id                       UUID,
    p_organization_id          VARCHAR,
    p_principal_user_id         VARCHAR,
    p_credential_identity_hash CHAR(64),
    p_error_code               VARCHAR,
    p_outcome_summary          VARCHAR
)
RETURNS TABLE (operation JSONB)
LANGUAGE sql
AS $$
    WITH updated AS (
        UPDATE fm.mcp_operation AS o
           SET status = 'failed',
               result = NULL,
               result_truncated = FALSE,
               error_code = p_error_code,
               outcome_summary = p_outcome_summary,
               finished_at = now(),
               updated_at = now(),
               expires_at = now() + make_interval(secs => o.retention_seconds)
         WHERE o.id = p_id
           AND o.organization_id = p_organization_id
           AND o.principal_user_id = p_principal_user_id
           AND o.credential_identity_hash = p_credential_identity_hash
           AND o.status = 'running'
        RETURNING o.*
    )
    SELECT fm.fn_mcp_operation_public(updated)
      FROM updated;
$$;

-- from 20092_mcp_operations.sql
CREATE FUNCTION fm.fn_mcp_operation_mark_unknown(
    p_id                       UUID,
    p_organization_id          VARCHAR,
    p_principal_user_id         VARCHAR,
    p_credential_identity_hash CHAR(64),
    p_outcome_summary          VARCHAR
)
RETURNS TABLE (operation JSONB)
LANGUAGE sql
AS $$
    WITH updated AS (
        UPDATE fm.mcp_operation AS o
           SET status = 'outcome_unknown',
               result = NULL,
               result_truncated = FALSE,
               error_code = NULL,
               outcome_summary = p_outcome_summary,
               finished_at = now(),
               updated_at = now()
         WHERE o.id = p_id
           AND o.organization_id = p_organization_id
           AND o.principal_user_id = p_principal_user_id
           AND o.credential_identity_hash = p_credential_identity_hash
           AND o.status = 'running'
        RETURNING o.*
    )
    SELECT fm.fn_mcp_operation_public(updated)
      FROM updated;
$$;

-- from 20098_scoped_automations.sql
CREATE OR REPLACE FUNCTION fm.fn_scoped_automation_rows(
    p_id UUID DEFAULT NULL
)
RETURNS TABLE (
    id UUID,
    name VARCHAR(120),
    device_ids TEXT[],
    schedule_json JSONB,
    method VARCHAR(128),
    params_json JSONB,
    deployment_state VARCHAR(16),
    execution_state VARCHAR(16),
    revision BIGINT,
    flow_id VARCHAR(100),
    authority_json JSONB,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    SELECT a.id, a.name, a.device_ids, a.schedule_json, a.method,
           a.params_json, a.deployment_state, a.execution_state, a.revision,
           a.flow_id, a.authority_json, a.created_at, a.updated_at
      FROM fm.scoped_automation a
     WHERE p_id IS NULL OR a.id = p_id;
$$;
