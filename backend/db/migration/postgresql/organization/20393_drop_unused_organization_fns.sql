--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: job creation goes through the *_job_create_authorized functions.
DROP FUNCTION IF EXISTS organization.fn_backup_job_create(VARCHAR, JSONB, VARCHAR, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_firmware_job_create(VARCHAR, JSONB, VARCHAR, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS organization.fn_certificate_job_create(VARCHAR, UUID, VARCHAR, JSONB, VARCHAR);
--------------DOWN
SET search_path TO organization;
-- from 6148_backup_jobs.sql
CREATE FUNCTION organization.fn_backup_job_create(
    p_tenant_id       VARCHAR,
    p_target          JSONB,
    p_mode            VARCHAR,
    p_created_by      VARCHAR,
    p_idempotency_key VARCHAR,
    p_request_hash    VARCHAR
)
RETURNS TABLE (id TEXT, created BOOLEAN)
LANGUAGE plpgsql
AS $$
DECLARE
    existing_id UUID;
    existing_request_hash VARCHAR;
BEGIN
    IF p_idempotency_key IS NOT NULL THEN
        SELECT j.id, j.request_hash
          INTO existing_id, existing_request_hash
          FROM organization.backup_jobs j
         WHERE j.tenant_id = p_tenant_id
           AND j.idempotency_key = p_idempotency_key
         LIMIT 1;

        IF existing_id IS NOT NULL THEN
            IF existing_request_hash <> p_request_hash THEN
                RAISE EXCEPTION 'idempotency key already used with different backup job payload'
                    USING ERRCODE = '23505';
            END IF;
            RETURN QUERY SELECT existing_id::text, false;
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    INSERT INTO organization.backup_jobs
        (tenant_id, target_summary, mode, idempotency_key, request_hash, status, created_by)
    VALUES (p_tenant_id, p_target, p_mode, p_idempotency_key, p_request_hash, 'queued', p_created_by)
    RETURNING backup_jobs.id::text, true;
END;
$$;

-- from 6148_backup_jobs.sql
CREATE FUNCTION organization.fn_firmware_job_create(
    p_tenant_id       VARCHAR,
    p_target          JSONB,
    p_mode            VARCHAR,
    p_created_by      VARCHAR,
    p_idempotency_key VARCHAR,
    p_request_hash    VARCHAR
)
RETURNS TABLE (id TEXT, created BOOLEAN)
LANGUAGE plpgsql
AS $$
DECLARE
    existing_id UUID;
    existing_request_hash VARCHAR;
BEGIN
    IF p_idempotency_key IS NOT NULL THEN
        SELECT j.id, j.request_hash
          INTO existing_id, existing_request_hash
          FROM organization.firmware_jobs j
         WHERE j.tenant_id = p_tenant_id
           AND j.idempotency_key = p_idempotency_key
         LIMIT 1;

        IF existing_id IS NOT NULL THEN
            IF existing_request_hash <> p_request_hash THEN
                RAISE EXCEPTION 'idempotency key already used with different firmware job payload'
                    USING ERRCODE = '23505';
            END IF;
            RETURN QUERY SELECT existing_id::text, false;
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    INSERT INTO organization.firmware_jobs
        (tenant_id, target_summary, mode, idempotency_key, request_hash, status, created_by)
    VALUES (p_tenant_id, p_target, p_mode, p_idempotency_key, p_request_hash, 'queued', p_created_by)
    RETURNING firmware_jobs.id::text, true;
END;
$$;

-- from 6140_fn_certificate_helpers.sql
CREATE FUNCTION organization.fn_certificate_job_create(
    p_tenant_id      VARCHAR,
    p_certificate_id UUID,
    p_slot           VARCHAR,
    p_target         JSONB,
    p_created_by     VARCHAR
)
RETURNS TABLE (id TEXT)
LANGUAGE sql
AS $$
    INSERT INTO organization.certificate_jobs
        (tenant_id, certificate_id, slot, target_summary, status, started_at, created_by)
    VALUES
        (p_tenant_id, p_certificate_id, p_slot, p_target, 'queued', now(), p_created_by)
    RETURNING id::text;
$$;
