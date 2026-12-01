--------------UP
-- A tenant that has a permanent whole-organization admin keeps one: removing
-- the last one, directly or by emptying its group, is refused with the domain
-- kind AssignmentLastTenantAdmin. Lives beside 20032, which owns the delete.

-- Qualified: the unqualified name failed for any caller whose search_path
-- lacks organization. Body otherwise as in organization/6112.
CREATE OR REPLACE FUNCTION organization.bump_authz_version_via_membership()
RETURNS trigger AS $$
DECLARE
    target_tenant VARCHAR(120);
    gid uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        gid := OLD.group_id;
    ELSE
        gid := NEW.group_id;
    END IF;
    SELECT tenant_id INTO target_tenant FROM organization.user_groups WHERE id = gid;
    IF target_tenant IS NOT NULL THEN
        UPDATE organization.profile
            SET authz_version = authz_version + 1
            WHERE id = target_tenant;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Serializes every change that can remove a tenant's last admin.
CREATE OR REPLACE FUNCTION organization.fn_tenant_admins_lock(
    p_tenant_id VARCHAR
)
RETURNS VOID
LANGUAGE sql
AS $$
    SELECT pg_advisory_xact_lock(hashtext('tenant-admins'), hashtext(p_tenant_id));
$$;

-- A permanent system admin assignment at scope all (no expiry, as emergency
-- access must not lapse), held by a user or by a group that has a member in
-- it or below it (group rights reach child groups). p_exclude_user_id asks
-- the same question as if that person could no longer sign in.
CREATE OR REPLACE FUNCTION organization.fn_tenant_has_live_admin(
    p_tenant_id       VARCHAR,
    p_exclude_user_id VARCHAR DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE member_groups(id) AS (
        SELECT m.group_id
          FROM organization.user_group_memberships m
          JOIN organization.user_groups g ON g.id = m.group_id
         WHERE g.tenant_id = p_tenant_id
           AND m.user_id IS DISTINCT FROM p_exclude_user_id
        UNION
        SELECT g.parent_group_id
          FROM organization.user_groups g
          JOIN member_groups mg ON mg.id = g.id
         WHERE g.parent_group_id IS NOT NULL
           AND g.tenant_id = p_tenant_id
    )
    SELECT EXISTS (
        SELECT 1
          FROM organization.assignments a
          JOIN organization.personas p ON p.id = a.persona_id
         WHERE a.tenant_id = p_tenant_id
           AND p.key = 'admin'
           AND p.is_system_managed
           AND p.tenant_id IS NULL
           AND a.scope @> '{"all": true}'::jsonb
           AND a.expires_at IS NULL
           AND (
               (a.subject_type = 'user'
                AND a.subject_id IS DISTINCT FROM p_exclude_user_id)
               OR (
                   a.subject_type = 'user_group'
                   AND a.subject_id IN (SELECT mg.id::text FROM member_groups mg)
               )
           )
    );
$$;

-- Deactivating or deleting this person would leave the tenant without the
-- permanent admin it has now. Read only; the identity provider call that
-- follows cannot share a database lock.
CREATE OR REPLACE FUNCTION organization.fn_user_is_last_tenant_admin(
    p_tenant_id VARCHAR,
    p_user_id   VARCHAR
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT organization.fn_tenant_has_live_admin(p_tenant_id)
       AND NOT organization.fn_tenant_has_live_admin(p_tenant_id, p_user_id);
$$;

-- Refuses only a change that ends a tenant's admins; a tenant that had none
-- (for example before the login-role backfill) is not blocked.
CREATE OR REPLACE FUNCTION organization.fn_assert_tenant_admin_kept(
    p_tenant_id VARCHAR,
    p_had_admin BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF p_had_admin AND NOT organization.fn_tenant_has_live_admin(p_tenant_id) THEN
        RAISE EXCEPTION 'the organization must keep at least one administrator'
            USING ERRCODE = 'P0001', DETAIL = 'AssignmentLastTenantAdmin';
    END IF;
END;
$$;

-- The personas that give each listed user rights: live assignments, direct or
-- through a group they are in (group rights reach child groups). A null
-- tenant reads every tenant (provider support listing).
CREATE OR REPLACE FUNCTION organization.fn_user_assigned_persona_keys(
    p_tenant_id VARCHAR,
    p_user_ids  TEXT[]
)
RETURNS TABLE (user_id TEXT, persona_key TEXT)
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE user_groups(user_id, group_id) AS (
        SELECT m.user_id::text, m.group_id
          FROM organization.user_group_memberships m
          JOIN organization.user_groups g ON g.id = m.group_id
         WHERE m.user_id = ANY(p_user_ids)
           AND (p_tenant_id IS NULL OR g.tenant_id = p_tenant_id)
        UNION
        SELECT ug.user_id, g.parent_group_id
          FROM user_groups ug
          JOIN organization.user_groups g ON g.id = ug.group_id
         WHERE g.parent_group_id IS NOT NULL
    ),
    subjects(user_id, subject_type, subject_id) AS (
        SELECT u, 'user', u FROM unnest(p_user_ids) AS u
        UNION ALL
        SELECT ug.user_id, 'user_group', ug.group_id::text FROM user_groups ug
    )
    SELECT DISTINCT s.user_id, p.key::text
      FROM subjects s
      JOIN organization.assignments a
        ON a.subject_type = s.subject_type AND a.subject_id = s.subject_id
      JOIN organization.personas p ON p.id = a.persona_id
     WHERE (p_tenant_id IS NULL OR a.tenant_id = p_tenant_id)
       AND (a.expires_at IS NULL OR a.expires_at > now())
     ORDER BY 1, 2;
$$;

-- Body as in ui/20032 plus the lock and the check after the delete.
CREATE OR REPLACE FUNCTION organization.fn_assignment_delete_with_dashboard_activity(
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

-- Body as in organization/6139 plus the lock and the check after the delete.
CREATE OR REPLACE FUNCTION organization.fn_user_group_remove_members(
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

--------------DOWN
CREATE OR REPLACE FUNCTION organization.fn_user_group_remove_members(
    p_group_id UUID,
    p_user_ids TEXT[]
)
RETURNS TABLE (user_id TEXT)
LANGUAGE sql
AS $$
    DELETE FROM organization.user_group_memberships
     WHERE group_id = p_group_id
       AND user_id = ANY(p_user_ids)
    RETURNING user_id::text;
$$;

CREATE OR REPLACE FUNCTION organization.fn_assignment_delete_with_dashboard_activity(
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
BEGIN
    SELECT a.subject_type,
           a.subject_id::TEXT AS subject_id,
           a.persona_id::TEXT AS persona_id,
           organization.fn_assignment_scope_external(a.id, a.scope) AS scope
      INTO v_assignment
      FROM organization.assignments a
     WHERE a.id = p_id
       AND a.tenant_id = p_tenant_id;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT deleted.id INTO v_deleted_id
      FROM organization.fn_assignment_delete(p_id, p_tenant_id) deleted;
    IF NOT FOUND THEN RETURN; END IF;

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

DROP FUNCTION IF EXISTS organization.fn_assert_tenant_admin_kept(VARCHAR, BOOLEAN);
DROP FUNCTION IF EXISTS organization.fn_user_assigned_persona_keys(VARCHAR, TEXT[]);
DROP FUNCTION IF EXISTS organization.fn_user_is_last_tenant_admin(VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_tenant_has_live_admin(VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_tenant_admins_lock(VARCHAR);

CREATE OR REPLACE FUNCTION organization.bump_authz_version_via_membership()
RETURNS trigger AS $$
DECLARE
    target_tenant VARCHAR(120);
    gid uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        gid := OLD.group_id;
    ELSE
        gid := NEW.group_id;
    END IF;
    SELECT tenant_id INTO target_tenant FROM user_groups WHERE id = gid;
    IF target_tenant IS NOT NULL THEN
        UPDATE organization.profile
            SET authz_version = authz_version + 1
            WHERE id = target_tenant;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
