--------------UP
-- Existing digests are converted in bounded application transactions before serving.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'organization.device_credentials'::regclass
           AND conname = 'device_credentials_digest_encrypted'
    ) THEN
        ALTER TABLE organization.device_credentials
            ADD CONSTRAINT device_credentials_digest_encrypted
            CHECK (ha1_hex ~ '^v4:[A-Za-z0-9_.-]+:a:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$') NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'organization.credential_pushes'::regclass
           AND conname = 'credential_pushes_digests_encrypted'
    ) THEN
        ALTER TABLE organization.credential_pushes
            ADD CONSTRAINT credential_pushes_digests_encrypted CHECK (
                (ha1_old_hex IS NULL OR ha1_old_hex ~ '^v4:[A-Za-z0-9_.-]+:a:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$')
                AND (ha1_new_hex IS NULL OR ha1_new_hex ~ '^v4:[A-Za-z0-9_.-]+:a:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$')
            ) NOT VALID;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_reassign_device_ownership(
    p_tenant_id VARCHAR,
    p_retained_device_id INT,
    p_temporary_device_id INT,
    p_new_external_id VARCHAR
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE id = p_retained_device_id
           AND organization_id = p_tenant_id
    ) OR NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE id = p_temporary_device_id
           AND organization_id = p_tenant_id
    ) THEN
        RAISE EXCEPTION 'replacement devices must belong to organization %',
            p_tenant_id;
    END IF;

    IF EXISTS (
        SELECT 1 FROM organization.backup_units
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.firmware_units
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.certificate_pushes
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.credential_pushes
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND (status = 'in_progress' OR
                (dispatch_state = 'dispatched' AND outcome_state = 'unknown'))
    ) THEN
        RAISE EXCEPTION 'device replacement blocked by in-progress work';
    END IF;

    DELETE FROM organization.group_members temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.group_members retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.group_id = temporary.group_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.group_members
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.tag_assignments temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.tag_assignments retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.tag_id = temporary.tag_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.tag_assignments
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.location_assignments temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.location_assignments retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.location_assignments
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.assignment_device_scope temporary
     WHERE temporary.tenant_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.assignment_device_scope retained
            WHERE retained.tenant_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.assignment_id = temporary.assignment_id
       );
    UPDATE organization.assignment_device_scope
       SET device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.tariff_assignment temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.tariff_assignment retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.scope_level = temporary.scope_level
              AND retained.dashboard_id IS NOT DISTINCT FROM temporary.dashboard_id
              AND retained.channel IS NOT DISTINCT FROM temporary.channel
       );
    UPDATE organization.tariff_assignment
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    UPDATE organization.backup_units
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.firmware_units
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.certificate_pushes
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.credential_pushes
       SET status = 'failed', outcome_state = 'stopped',
           last_error = 'hardware_replacement', finished_at = now()
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';

    UPDATE organization.backup_units
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.firmware_units
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.certificate_pushes
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.credential_pushes
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.credential_reveal_audit
       SET logical_device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;

    -- Credentials describe hardware state. Retire the old hardware first so
    -- the new hardware can become the one active credential without conflict.
    UPDATE organization.device_credentials
       SET retired_at = now(),
           retired_reason = 'hardware_replacement'
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND retired_at IS NULL;

    UPDATE organization.device_credentials
       SET logical_device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
END;
$$;

--------------DOWN
-- Ciphertext is retained; rollback requires a digest-aware application version.
ALTER TABLE organization.credential_pushes
    DROP CONSTRAINT IF EXISTS credential_pushes_digests_encrypted;
ALTER TABLE organization.device_credentials
    DROP CONSTRAINT IF EXISTS device_credentials_digest_encrypted;

CREATE OR REPLACE FUNCTION organization.fn_reassign_device_ownership(
    p_tenant_id VARCHAR,
    p_retained_device_id INT,
    p_temporary_device_id INT,
    p_new_external_id VARCHAR
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE id = p_retained_device_id
           AND organization_id = p_tenant_id
    ) OR NOT EXISTS (
        SELECT 1 FROM device.list
         WHERE id = p_temporary_device_id
           AND organization_id = p_tenant_id
    ) THEN
        RAISE EXCEPTION 'replacement devices must belong to organization %',
            p_tenant_id;
    END IF;

    IF EXISTS (
        SELECT 1 FROM organization.backup_units
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.firmware_units
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.certificate_pushes
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) OR EXISTS (
        SELECT 1 FROM organization.credential_pushes
         WHERE tenant_id = p_tenant_id
           AND logical_device_id IN (
               p_retained_device_id, p_temporary_device_id
           )
           AND status = 'in_progress'
    ) THEN
        RAISE EXCEPTION 'device replacement blocked by in-progress work';
    END IF;

    DELETE FROM organization.group_members temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.group_members retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.group_id = temporary.group_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.group_members
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.tag_assignments temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.tag_assignments retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.tag_id = temporary.tag_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.tag_assignments
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.location_assignments temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.location_assignments retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.subject_type = temporary.subject_type
              AND retained.subject_id IS NOT DISTINCT FROM temporary.subject_id
              AND retained.entity_suffix IS NOT DISTINCT FROM temporary.entity_suffix
       );
    UPDATE organization.location_assignments
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.assignment_device_scope temporary
     WHERE temporary.tenant_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.assignment_device_scope retained
            WHERE retained.tenant_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.assignment_id = temporary.assignment_id
       );
    UPDATE organization.assignment_device_scope
       SET device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    DELETE FROM organization.tariff_assignment temporary
     WHERE temporary.organization_id = p_tenant_id
       AND temporary.device_id = p_temporary_device_id
       AND EXISTS (
           SELECT 1 FROM organization.tariff_assignment retained
            WHERE retained.organization_id = p_tenant_id
              AND retained.device_id = p_retained_device_id
              AND retained.scope_level = temporary.scope_level
              AND retained.dashboard_id IS NOT DISTINCT FROM temporary.dashboard_id
              AND retained.channel IS NOT DISTINCT FROM temporary.channel
       );
    UPDATE organization.tariff_assignment
       SET device_id = p_retained_device_id
     WHERE organization_id = p_tenant_id
       AND device_id = p_temporary_device_id;

    UPDATE organization.backup_units
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.firmware_units
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.certificate_pushes
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';
    UPDATE organization.credential_pushes
       SET device_id = p_new_external_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND status = 'queued';

    UPDATE organization.backup_units
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.firmware_units
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.certificate_pushes
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.credential_pushes
       SET logical_device_id = p_retained_device_id,
           device_id = CASE WHEN status = 'queued'
               THEN p_new_external_id ELSE device_id END
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
    UPDATE organization.credential_reveal_audit
       SET logical_device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;

    -- Credentials describe hardware state. Retire the old hardware first so
    -- the new hardware can become the one active credential without conflict.
    UPDATE organization.device_credentials
       SET retired_at = now(),
           retired_reason = 'hardware_replacement'
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_retained_device_id
       AND retired_at IS NULL;

    UPDATE organization.device_credentials
       SET logical_device_id = p_retained_device_id
     WHERE tenant_id = p_tenant_id
       AND logical_device_id = p_temporary_device_id;
END;
$$;
