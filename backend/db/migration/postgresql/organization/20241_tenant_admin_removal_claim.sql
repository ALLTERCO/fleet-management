--------------UP
-- Deactivate and delete happen in the identity provider, which cannot share a
-- database lock. A person being removed is claimed here first, under the
-- tenant-admins lock, so the check and the claim are one step and a parallel
-- removal sees it. A claimed person no longer counts as an admin.
CREATE TABLE IF NOT EXISTS organization.tenant_admin_removal (
    user_id    VARCHAR PRIMARY KEY,
    tenant_id  VARCHAR(120) NOT NULL
        REFERENCES organization.profile(id) ON DELETE CASCADE,
    claimed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenant_admin_removal_tenant_idx
    ON organization.tenant_admin_removal (tenant_id);

-- The people who give a tenant a permanent whole-organization admin: a direct
-- assignment, or membership of an admin group or a group below it (group
-- rights reach child groups). People claimed for removal are left out.
CREATE OR REPLACE FUNCTION organization.fn_tenant_admin_user_ids(
    p_tenant_id VARCHAR
)
RETURNS TABLE (user_id TEXT)
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE admin_assignments AS (
        SELECT a.subject_type, a.subject_id
          FROM organization.assignments a
          JOIN organization.personas p ON p.id = a.persona_id
         WHERE a.tenant_id = p_tenant_id
           AND p.key = 'admin'
           AND p.is_system_managed
           AND p.tenant_id IS NULL
           AND a.scope @> '{"all": true}'::jsonb
           AND a.expires_at IS NULL
    ),
    admin_groups(id) AS (
        SELECT g.id
          FROM organization.user_groups g
          JOIN admin_assignments aa
            ON aa.subject_type = 'user_group' AND aa.subject_id = g.id::text
         WHERE g.tenant_id = p_tenant_id
        UNION
        SELECT g.id
          FROM organization.user_groups g
          JOIN admin_groups ag ON g.parent_group_id = ag.id
         WHERE g.tenant_id = p_tenant_id
    ),
    holders(user_id) AS (
        SELECT aa.subject_id::text FROM admin_assignments aa
         WHERE aa.subject_type = 'user'
        UNION
        SELECT m.user_id::text
          FROM organization.user_group_memberships m
          JOIN admin_groups ag ON ag.id = m.group_id
    )
    SELECT h.user_id
      FROM holders h
     WHERE NOT EXISTS (
         SELECT 1 FROM organization.tenant_admin_removal r
          WHERE r.user_id = h.user_id
     );
$$;

-- Body of ui/20210 expressed through the holder list, so both answer the same.
CREATE OR REPLACE FUNCTION organization.fn_tenant_has_live_admin(
    p_tenant_id       VARCHAR,
    p_exclude_user_id VARCHAR DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1 FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u
         WHERE u.user_id IS DISTINCT FROM p_exclude_user_id
    );
$$;

-- The caller checks the other admins against the identity provider first and
-- passes the ones it found active. False, and no claim, when the person is an
-- admin and no other unclaimed admin was found active: the removal could end
-- the tenant's working admins. Unchecked admins never count (fail closed).
CREATE OR REPLACE FUNCTION organization.fn_tenant_admin_removal_claim(
    p_tenant_id       VARCHAR,
    p_user_id         VARCHAR,
    p_active_user_ids TEXT[]
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM organization.fn_tenant_admins_lock(p_tenant_id);
    IF EXISTS (
           SELECT 1 FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u
            WHERE u.user_id = p_user_id
       )
       AND NOT EXISTS (
           SELECT 1 FROM organization.fn_tenant_admin_user_ids(p_tenant_id) u
            WHERE u.user_id <> p_user_id
              AND u.user_id = ANY(p_active_user_ids)
       ) THEN
        RETURN FALSE;
    END IF;
    INSERT INTO organization.tenant_admin_removal (user_id, tenant_id)
    VALUES (p_user_id, p_tenant_id)
    ON CONFLICT (user_id) DO NOTHING;
    RETURN TRUE;
END;
$$;

-- The removal failed or was undone: the person counts as an admin again.
CREATE OR REPLACE FUNCTION organization.fn_tenant_admin_removal_release(
    p_tenant_id VARCHAR,
    p_user_id   VARCHAR
)
RETURNS VOID
LANGUAGE sql
AS $$
    DELETE FROM organization.tenant_admin_removal
     WHERE user_id = p_user_id AND tenant_id = p_tenant_id;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_tenant_admin_removal_release(VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_tenant_admin_removal_claim(VARCHAR, VARCHAR, TEXT[]);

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

DROP FUNCTION IF EXISTS organization.fn_tenant_admin_user_ids(VARCHAR);

-- Loses which people were mid-removal; they count as admins again.
DROP TABLE IF EXISTS organization.tenant_admin_removal;
