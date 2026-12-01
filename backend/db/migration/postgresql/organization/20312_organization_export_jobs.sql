--------------UP
CREATE TABLE IF NOT EXISTS organization.export_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id text NOT NULL,
    requested_by text NOT NULL,
    key_digest text NOT NULL CHECK (key_digest ~ '^[a-f0-9]{64}$'),
    authority jsonb NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','preparing','ready','failed','expired','revoked')),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz,
    failure_code text,
    lease_token uuid,
    lease_until timestamptz,
    worker_id text,
    archive_bytes bigint,
    purged_at timestamptz,
    UNIQUE (organization_id,requested_by,key_digest)
);
CREATE UNIQUE INDEX IF NOT EXISTS export_job_one_active ON organization.export_job(organization_id)
    WHERE state IN ('queued','preparing');
CREATE INDEX IF NOT EXISTS export_job_queue ON organization.export_job(requested_at,id)
    WHERE state IN ('queued','preparing');

CREATE OR REPLACE FUNCTION organization.fn_export_job_json(p_job organization.export_job)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('id',p_job.id,'state',
        CASE WHEN p_job.state='ready' AND p_job.expires_at<=clock_timestamp() THEN 'expired' ELSE p_job.state END,
        'requestedAt',p_job.requested_at,'expiresAt',p_job.expires_at,'failureCode',p_job.failure_code);
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_admit(p_org text,p_actor text,p_key text,p_authority jsonb)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE existing organization.export_job;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('organization-export:'||p_org,0));
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||p_org,0));
    IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_org)
       OR NOT EXISTS (SELECT 1 FROM organization.profile WHERE id=p_org) THEN
        RETURN QUERY SELECT jsonb_build_object('error','closed'); RETURN;
    END IF;
    IF p_actor IS NULL OR length(p_actor) NOT BETWEEN 1 AND 120
       OR p_authority->>'kind' IS DISTINCT FROM 'user'
       OR p_authority->>'tenantId' IS DISTINCT FROM p_org
       OR p_authority->>'userId' IS DISTINCT FROM p_actor
       OR p_authority ? 'credentialId' OR p_authority ? 'credentialBoundary' THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid export authority';
    END IF;
    SELECT * INTO existing FROM organization.export_job WHERE organization_id=p_org AND requested_by=p_actor AND key_digest=p_key;
    IF FOUND THEN RETURN QUERY SELECT organization.fn_export_job_json(existing); RETURN; END IF;
    SELECT * INTO existing FROM organization.export_job WHERE organization_id=p_org AND requested_by=p_actor
      AND (state IN ('queued','preparing') OR (state='ready' AND expires_at>clock_timestamp()))
      ORDER BY requested_at DESC LIMIT 1;
    IF FOUND THEN RETURN QUERY SELECT organization.fn_export_job_json(existing); RETURN; END IF;
    IF EXISTS (SELECT 1 FROM organization.export_job WHERE organization_id=p_org AND state IN ('queued','preparing')) THEN
        RETURN QUERY SELECT jsonb_build_object('error','busy'); RETURN;
    END IF;
    INSERT INTO organization.export_job(organization_id,requested_by,key_digest,authority)
      VALUES(p_org,p_actor,p_key,p_authority) RETURNING * INTO existing;
    RETURN QUERY SELECT organization.fn_export_job_json(existing);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_get(p_org text,p_actor text,p_id uuid DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT (SELECT organization.fn_export_job_json(job) FROM organization.export_job job
      WHERE organization_id=p_org AND requested_by=p_actor AND (p_id IS NULL OR id=p_id)
      AND NOT EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_org)
      ORDER BY requested_at DESC,id DESC LIMIT 1);
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_claim(p_worker text)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE candidate organization.export_job;
BEGIN
    SELECT * INTO candidate FROM organization.export_job
      WHERE (state='queued' OR (state='preparing' AND lease_until<clock_timestamp()))
      AND NOT EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=export_job.organization_id)
      ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
    IF NOT FOUND THEN RETURN QUERY SELECT NULL::jsonb; RETURN; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||candidate.organization_id,0));
    IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=candidate.organization_id) THEN
      RETURN QUERY SELECT NULL::jsonb; RETURN;
    END IF;
    UPDATE organization.export_job SET state='preparing',lease_token=gen_random_uuid(),
      lease_until=clock_timestamp()+interval '1 minute',worker_id=p_worker
      WHERE id=candidate.id RETURNING * INTO candidate;
    RETURN QUERY SELECT organization.fn_export_job_json(candidate)||jsonb_build_object(
      'organizationId',candidate.organization_id,'actorUserId',candidate.requested_by,
      'leaseToken',candidate.lease_token,'authority',candidate.authority);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_renew(p_id uuid,p_token uuid)
RETURNS TABLE(result boolean) LANGUAGE plpgsql AS $$
DECLARE tenant text;
BEGIN
    SELECT organization_id INTO tenant FROM organization.export_job WHERE id=p_id;
    IF tenant IS NULL THEN RETURN QUERY SELECT false; RETURN; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
    UPDATE organization.export_job SET lease_until=clock_timestamp()+interval '1 minute'
      WHERE id=p_id AND lease_token=p_token AND state='preparing' AND lease_until>clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant);
    RETURN QUERY SELECT FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_settle(p_id uuid,p_token uuid,p_state text,p_failure text,p_bytes bigint)
RETURNS TABLE(result boolean) LANGUAGE plpgsql AS $$
DECLARE tenant text;
BEGIN
    IF p_state NOT IN ('ready','failed') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid export settlement'; END IF;
    SELECT organization_id INTO tenant FROM organization.export_job WHERE id=p_id;
    IF tenant IS NULL THEN RETURN QUERY SELECT false; RETURN; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
    UPDATE organization.export_job SET state=p_state,failure_code=p_failure,archive_bytes=p_bytes,
      expires_at=CASE WHEN p_state='ready' THEN clock_timestamp()+interval '7 days' ELSE NULL END,
      lease_until=NULL
      WHERE id=p_id AND lease_token=p_token AND state='preparing' AND lease_until>clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant);
    RETURN QUERY SELECT FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_download(p_org text,p_actor text,p_id uuid)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT (SELECT jsonb_build_object('id',id,'leaseToken',lease_token,'archiveBytes',archive_bytes) FROM organization.export_job
      WHERE id=p_id AND organization_id=p_org AND requested_by=p_actor AND state='ready' AND expires_at>clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=p_org));
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_cleanup(p_org text DEFAULT NULL)
RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
BEGIN
    UPDATE organization.export_job SET state='revoked',lease_until=NULL
      WHERE state NOT IN ('revoked','expired') AND (organization_id=p_org OR EXISTS (
        SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=export_job.organization_id));
    UPDATE organization.export_job SET state='expired',lease_until=NULL
      WHERE state='ready' AND expires_at<=clock_timestamp();
    RETURN QUERY SELECT jsonb_build_object('id',id) FROM organization.export_job
      WHERE state IN ('failed','expired','revoked') AND purged_at IS NULL
      AND (p_org IS NULL OR organization_id=p_org) ORDER BY requested_at,id LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_export_job_purged(p_id uuid)
RETURNS TABLE(result boolean) LANGUAGE plpgsql AS $$
BEGIN
    UPDATE organization.export_job SET purged_at=clock_timestamp(),authority='{}'::jsonb
      WHERE id=p_id AND state IN ('failed','expired','revoked');
    RETURN QUERY SELECT FOUND;
END;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_export_job_purged(uuid);
DROP FUNCTION IF EXISTS organization.fn_export_job_cleanup(text);
DROP FUNCTION IF EXISTS organization.fn_export_job_download(text,text,uuid);
DROP FUNCTION IF EXISTS organization.fn_export_job_settle(uuid,uuid,text,text,bigint);
DROP FUNCTION IF EXISTS organization.fn_export_job_renew(uuid,uuid);
DROP FUNCTION IF EXISTS organization.fn_export_job_claim(text);
DROP FUNCTION IF EXISTS organization.fn_export_job_get(text,text,uuid);
DROP FUNCTION IF EXISTS organization.fn_export_job_admit(text,text,text,jsonb);
DROP FUNCTION IF EXISTS organization.fn_export_job_json(organization.export_job);
DROP TABLE IF EXISTS organization.export_job;
