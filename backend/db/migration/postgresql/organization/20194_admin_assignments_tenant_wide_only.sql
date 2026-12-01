--------------UP
-- Data only. The system admin persona is now assignable only tenant-wide
-- (scope all). Move every existing admin assignment that has a partial scope
-- to the system manager persona, keeping the same scope, reason, comment and
-- expiry. Tenant-wide admin assignments (scope all = true) are not touched.
-- Each converted row is recorded in organization.authz_audit as
-- assignment.persona_changed, in the same statement, so the DOWN section can
-- find exactly these rows. Rerun safe: a converted row is no longer an admin
-- assignment, so a second run matches nothing and writes no second audit row.
-- The assignments trigger bumps authz_version, so caches re-read the change.
WITH admin_persona AS (
    SELECT id FROM organization.personas
     WHERE key = 'admin' AND tenant_id IS NULL AND is_system_managed
),
manager_persona AS (
    SELECT id FROM organization.personas
     WHERE key = 'manager' AND tenant_id IS NULL AND is_system_managed
),
converted AS (
    UPDATE organization.assignments a
       SET persona_id = (SELECT id FROM manager_persona)
     WHERE a.persona_id = (SELECT id FROM admin_persona)
       AND (SELECT id FROM manager_persona) IS NOT NULL
       AND a.scope->>'all' IS DISTINCT FROM 'true'
    RETURNING a.id, a.tenant_id, a.subject_type, a.subject_id, a.scope
)
INSERT INTO organization.authz_audit
    (tenant_id, actor_id, action, target_type, target_id, payload)
SELECT c.tenant_id,
       'system:migration-20194',
       'assignment.persona_changed',
       'assignment',
       c.id::text,
       jsonb_build_object(
           'fromPersonaKey', 'admin',
           'toPersonaKey', 'manager',
           'subjectType', c.subject_type,
           'subjectId', c.subject_id,
           'scope', c.scope,
           'hasDeviceScope', EXISTS (
               SELECT 1 FROM organization.assignment_device_scope s
                WHERE s.assignment_id = c.id
           ),
           'reason', 'admin persona is tenant-wide only'
       )
  FROM converted c;

--------------DOWN
-- Moves back the assignments this migration converted, found by their
-- assignment.persona_changed audit rows from 'system:migration-20194', and
-- only while the row is still on the manager persona. A row whose persona an
-- operator changed afterwards, or that was deleted, is not restored. The
-- audit rows are kept as history. Rows that were already manager before the
-- UP are never touched, because they have no such audit row.
UPDATE organization.assignments a
   SET persona_id = (
       SELECT id FROM organization.personas
        WHERE key = 'admin' AND tenant_id IS NULL AND is_system_managed
   )
 WHERE a.persona_id = (
       SELECT id FROM organization.personas
        WHERE key = 'manager' AND tenant_id IS NULL AND is_system_managed
   )
   AND EXISTS (
       SELECT 1 FROM organization.authz_audit au
        WHERE au.tenant_id = a.tenant_id
          AND au.target_type = 'assignment'
          AND au.target_id = a.id::text
          AND au.action = 'assignment.persona_changed'
          AND au.actor_id = 'system:migration-20194'
   );
