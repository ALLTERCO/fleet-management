--------------UP
-- Every change that can take admin rights from a person (assignment delete,
-- group member removal, group move, group delete) keeps one admin who can
-- still sign in. Sign-in state lives in the identity provider, so the caller
-- checks it outside the lock and passes the admins it found active. A change
-- that takes rights from nobody needs no check. One that does, without the
-- list, is refused with TenantAdminLiveCheck so the caller checks and retries.

-- Run after the change, under fn_tenant_admins_lock. p_before: the admins
-- before the change. p_active: admins found active, or NULL if not checked.
CREATE OR REPLACE FUNCTION organization.fn_tenant_admins_kept(
    p_tenant_id VARCHAR,
    p_before    TEXT[],
    p_active    TEXT[]
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM unnest(p_before) b(user_id)
         WHERE b.user_id NOT IN (
             SELECT u.user_id FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u
         )
    ) THEN
        RETURN;
    END IF;
    IF p_active IS NULL THEN
        RAISE EXCEPTION 'an administrator loses rights; check who can still sign in'
            USING ERRCODE = 'P0001', DETAIL = 'TenantAdminLiveCheck';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u
         WHERE u.user_id = ANY(p_active)
    ) THEN
        RAISE EXCEPTION 'the organization must keep at least one administrator'
            USING ERRCODE = 'P0001', DETAIL = 'AssignmentLastTenantAdmin';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_tenant_admin_ids_array(
    p_tenant_id VARCHAR
)
RETURNS TEXT[]
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(array_agg(u.user_id), '{}')
      FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u;
$$;

-- Body as in ui/20210 with the live guard in place of the count guard.
DROP FUNCTION IF EXISTS organization.fn_assignment_delete_with_dashboard_activity(UUID, VARCHAR, VARCHAR);
CREATE FUNCTION organization.fn_assignment_delete_with_dashboard_activity(
    p_id                     UUID,
    p_tenant_id              VARCHAR,
    p_activity_actor_user_id VARCHAR,
    p_active_admin_ids       TEXT[] DEFAULT NULL
)
RETURNS TABLE (id TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_assignment RECORD;
    v_deleted_id TEXT;
    v_before     TEXT[];
BEGIN
    PERFORM organization.fn_tenant_admins_lock(p_tenant_id);

    SELECT a.subject_type,
           a.subject_id::TEXT AS subject_id,
           a.persona_id::TEXT AS persona_id,
           organization.fn_assignment_scope_external(a.id, a.scope) AS scope
      INTO v_assignment
      FROM organization.assignments a
     WHERE a.id = p_id
       AND a.tenant_id = p_tenant_id;
    IF NOT FOUND THEN RETURN; END IF;

    v_before := organization.fn_tenant_admin_ids_array(p_tenant_id);

    SELECT deleted.id INTO v_deleted_id
      FROM organization.fn_assignment_delete(p_id, p_tenant_id) deleted;
    IF NOT FOUND THEN RETURN; END IF;

    PERFORM organization.fn_tenant_admins_kept(p_tenant_id, v_before, p_active_admin_ids);

    PERFORM ui.fn_dashboard_assignment_activity(
        p_tenant_id,
        p_activity_actor_user_id,
        'unshared',
        v_deleted_id,
        v_assignment.subject_type,
        v_assignment.subject_id,
        v_assignment.persona_id,
        v_assignment.scope,
        FALSE
    );

    RETURN QUERY SELECT v_deleted_id;
END;
$$;

-- Body as in ui/20210 with the live guard in place of the count guard.
DROP FUNCTION IF EXISTS organization.fn_user_group_remove_members(UUID, TEXT[]);
CREATE FUNCTION organization.fn_user_group_remove_members(
    p_group_id         UUID,
    p_user_ids         TEXT[],
    p_active_admin_ids TEXT[] DEFAULT NULL
)
RETURNS TABLE (user_id TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_tenant VARCHAR;
    v_before TEXT[];
BEGIN
    SELECT g.tenant_id INTO v_tenant
      FROM organization.user_groups g
     WHERE g.id = p_group_id;
    IF NOT FOUND THEN RETURN; END IF;

    PERFORM organization.fn_tenant_admins_lock(v_tenant);
    v_before := organization.fn_tenant_admin_ids_array(v_tenant);

    RETURN QUERY
        WITH removed AS (
            DELETE FROM organization.user_group_memberships m
             WHERE m.group_id = p_group_id
               AND m.user_id = ANY(p_user_ids)
            RETURNING m.user_id
        )
        SELECT removed.user_id::text FROM removed;

    PERFORM organization.fn_tenant_admins_kept(v_tenant, v_before, p_active_admin_ids);
END;
$$;

-- Body as in organization/6142. A move takes inherited admin rights from the
-- group's members, so it holds the lock and keeps an active admin.
DROP FUNCTION IF EXISTS organization.fn_user_group_update(UUID, VARCHAR, VARCHAR, TEXT, UUID, BOOLEAN, BOOLEAN);
CREATE FUNCTION organization.fn_user_group_update(
    p_id                UUID,
    p_tenant_id         VARCHAR,
    p_name              VARCHAR,
    p_description       TEXT,
    p_parent_group_id   UUID,
    p_reparent          BOOLEAN,
    p_clear_description BOOLEAN DEFAULT FALSE,
    p_active_admin_ids  TEXT[] DEFAULT NULL
)
RETURNS TABLE (
    id              TEXT,
    tenant_id       TEXT,
    name            VARCHAR,
    description     TEXT,
    parent_group_id TEXT,
    created_at      TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_before TEXT[];
BEGIN
    IF p_reparent THEN
        PERFORM organization.fn_tenant_admins_lock(p_tenant_id);
        v_before := organization.fn_tenant_admin_ids_array(p_tenant_id);
    END IF;

    RETURN QUERY
        UPDATE organization.user_groups g
           SET name            = COALESCE(p_name, g.name),
               description     = CASE WHEN p_clear_description
                                           THEN NULL
                                      ELSE COALESCE(p_description, g.description) END,
               parent_group_id = CASE WHEN p_reparent
                                        THEN p_parent_group_id
                                        ELSE g.parent_group_id
                                   END
         WHERE g.id = p_id AND g.tenant_id = p_tenant_id
        RETURNING g.id::text, g.tenant_id::text, g.name::varchar, g.description,
                  g.parent_group_id::text, g.created_at;

    IF p_reparent THEN
        PERFORM organization.fn_tenant_admins_kept(p_tenant_id, v_before, p_active_admin_ids);
    END IF;
END;
$$;

-- Body as in organization/6139. Deleting a group below an admin group drops
-- its members' inherited rights, so it holds the lock and keeps an active admin.
DROP FUNCTION IF EXISTS organization.fn_user_group_delete_safe(UUID, VARCHAR);
CREATE FUNCTION organization.fn_user_group_delete_safe(
    p_id               UUID,
    p_tenant_id        VARCHAR,
    p_active_admin_ids TEXT[] DEFAULT NULL
)
RETURNS TABLE (ref_count INT, deleted_count INT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_before  TEXT[];
    v_refs    INT;
    v_deleted INT;
BEGIN
    PERFORM organization.fn_tenant_admins_lock(p_tenant_id);
    v_before := organization.fn_tenant_admin_ids_array(p_tenant_id);

    SELECT count(*)::int INTO v_refs
      FROM organization.assignments a
     WHERE a.subject_type = 'user_group'
       AND a.subject_id = p_id::text
       AND a.tenant_id = p_tenant_id;

    v_deleted := 0;
    IF v_refs = 0 THEN
        DELETE FROM organization.user_groups g
         WHERE g.id = p_id AND g.tenant_id = p_tenant_id;
        GET DIAGNOSTICS v_deleted = ROW_COUNT;
    END IF;

    PERFORM organization.fn_tenant_admins_kept(p_tenant_id, v_before, p_active_admin_ids);
    RETURN QUERY SELECT v_refs, v_deleted;
END;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_user_group_delete_safe(UUID, VARCHAR, TEXT[]);
CREATE FUNCTION organization.fn_user_group_delete_safe(
    p_id        UUID,
    p_tenant_id VARCHAR
)
RETURNS TABLE (ref_count INT, deleted_count INT)
LANGUAGE sql
AS $$
    WITH refs AS (
        SELECT count(*)::int AS n
          FROM organization.assignments
         WHERE subject_type = 'user_group'
           AND subject_id = p_id::text
           AND tenant_id = p_tenant_id
    ),
    deleted AS (
        DELETE FROM organization.user_groups
         WHERE id = p_id
           AND tenant_id = p_tenant_id
           AND (SELECT n FROM refs) = 0
        RETURNING id
    )
    SELECT (SELECT n FROM refs),
           (SELECT count(*)::int FROM deleted);
$$;

DROP FUNCTION IF EXISTS organization.fn_user_group_update(UUID, VARCHAR, VARCHAR, TEXT, UUID, BOOLEAN, BOOLEAN, TEXT[]);
CREATE FUNCTION organization.fn_user_group_update(
    p_id                UUID,
    p_tenant_id         VARCHAR,
    p_name              VARCHAR,
    p_description       TEXT,
    p_parent_group_id   UUID,
    p_reparent          BOOLEAN,
    p_clear_description BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
    id              TEXT,
    tenant_id       TEXT,
    name            VARCHAR,
    description     TEXT,
    parent_group_id TEXT,
    created_at      TIMESTAMPTZ
)
LANGUAGE sql
AS $$
    UPDATE organization.user_groups
       SET name            = COALESCE(p_name, name),
           description     = CASE WHEN p_clear_description
                                       THEN NULL
                                  ELSE COALESCE(p_description, description) END,
           parent_group_id = CASE WHEN p_reparent
                                    THEN p_parent_group_id
                                    ELSE parent_group_id
                               END
     WHERE id = p_id AND tenant_id = p_tenant_id
    RETURNING id::text, tenant_id::text, name, description,
              parent_group_id::text, created_at;
$$;

DROP FUNCTION IF EXISTS organization.fn_user_group_remove_members(UUID, TEXT[], TEXT[]);
CREATE FUNCTION organization.fn_user_group_remove_members(
    p_group_id UUID,
    p_user_ids TEXT[]
)
RETURNS TABLE (user_id TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_tenant    VARCHAR;
    v_had_admin BOOLEAN;
BEGIN
    SELECT g.tenant_id INTO v_tenant
      FROM organization.user_groups g
     WHERE g.id = p_group_id;
    IF NOT FOUND THEN RETURN; END IF;

    PERFORM organization.fn_tenant_admins_lock(v_tenant);
    v_had_admin := organization.fn_tenant_has_live_admin(v_tenant);

    RETURN QUERY
        WITH removed AS (
            DELETE FROM organization.user_group_memberships m
             WHERE m.group_id = p_group_id
               AND m.user_id = ANY(p_user_ids)
            RETURNING m.user_id
        )
        SELECT removed.user_id::text FROM removed;

    PERFORM organization.fn_assert_tenant_admin_kept(v_tenant, v_had_admin);
END;
$$;

DROP FUNCTION IF EXISTS organization.fn_assignment_delete_with_dashboard_activity(UUID, VARCHAR, VARCHAR, TEXT[]);
CREATE FUNCTION organization.fn_assignment_delete_with_dashboard_activity(
    p_id                     UUID,
    p_tenant_id              VARCHAR,
    p_activity_actor_user_id VARCHAR
)
RETURNS TABLE (id TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_assignment RECORD;
    v_deleted_id TEXT;
    v_had_admin  BOOLEAN;
BEGIN
    PERFORM organization.fn_tenant_admins_lock(p_tenant_id);

    SELECT a.subject_type,
           a.subject_id::TEXT AS subject_id,
           a.persona_id::TEXT AS persona_id,
           organization.fn_assignment_scope_external(a.id, a.scope) AS scope
      INTO v_assignment
      FROM organization.assignments a
     WHERE a.id = p_id
       AND a.tenant_id = p_tenant_id;
    IF NOT FOUND THEN RETURN; END IF;

    v_had_admin := organization.fn_tenant_has_live_admin(p_tenant_id);

    SELECT deleted.id INTO v_deleted_id
      FROM organization.fn_assignment_delete(p_id, p_tenant_id) deleted;
    IF NOT FOUND THEN RETURN; END IF;

    PERFORM organization.fn_assert_tenant_admin_kept(p_tenant_id, v_had_admin);

    PERFORM ui.fn_dashboard_assignment_activity(
        p_tenant_id,
        p_activity_actor_user_id,
        'unshared',
        v_deleted_id,
        v_assignment.subject_type,
        v_assignment.subject_id,
        v_assignment.persona_id,
        v_assignment.scope,
        FALSE
    );

    RETURN QUERY SELECT v_deleted_id;
END;
$$;

DROP FUNCTION IF EXISTS organization.fn_tenant_admin_ids_array(VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_tenant_admins_kept(VARCHAR, TEXT[], TEXT[]);
