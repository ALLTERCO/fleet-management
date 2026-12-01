--------------UP
SET search_path TO public;

-- The tenant row lock stays: it orders ID commits for the reader cursor.
CREATE OR REPLACE FUNCTION fm.fn_event_journal_insert(
    p_organization_id VARCHAR,
    p_event_type VARCHAR,
    p_resource_kind VARCHAR,
    p_resource_id VARCHAR,
    p_job_id VARCHAR,
    p_device_ids VARCHAR[],
    p_job_kind VARCHAR,
    p_user_id VARCHAR,
    p_payload JSONB,
    p_deduplication_key VARCHAR
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_id BIGINT;
    v_pruned_id BIGINT;
    v_retained_count INTEGER;
    v_pruned_count INTEGER;
BEGIN
    IF p_organization_id IS NULL OR length(p_organization_id) > 160
        OR p_resource_id IS NULL OR length(p_resource_id) > 160
        OR p_event_type IS NULL OR length(p_event_type) > 120
        OR p_deduplication_key IS NOT NULL AND length(p_deduplication_key) > 240
        OR coalesce(cardinality(p_device_ids), 0) > 200
        OR jsonb_typeof(coalesce(p_payload, '{}'::JSONB)) IS DISTINCT FROM 'object'
        OR octet_length(coalesce(p_payload, '{}'::JSONB)::TEXT) > 4096 THEN
        RAISE EXCEPTION 'event journal input exceeds limits';
    END IF;

    INSERT INTO fm.event_journal_watermark (organization_id)
    VALUES (p_organization_id)
    ON CONFLICT (organization_id) DO NOTHING;

    -- This tenant row serializes ID allocation through commit. A later ID for
    -- the same tenant therefore cannot commit before an earlier ID.
    PERFORM 1
      FROM fm.event_journal_watermark
     WHERE organization_id = p_organization_id
     FOR UPDATE;

    IF p_deduplication_key IS NOT NULL THEN
        SELECT id INTO v_id
          FROM fm.event_journal
         WHERE organization_id = p_organization_id
           AND deduplication_key = p_deduplication_key;
        IF v_id IS NOT NULL THEN
            RETURN v_id;
        END IF;
    END IF;

    SELECT retained_count
      INTO STRICT v_retained_count
      FROM fm.event_journal_watermark
     WHERE organization_id = p_organization_id;
    -- At the cap, drop the oldest 1000 rows at once; under the tenant lock a short delete means no rows are left.
    IF v_retained_count >= 100000 THEN
        WITH doomed AS (
            SELECT id
              FROM fm.event_journal
             WHERE organization_id = p_organization_id
             ORDER BY id ASC
             LIMIT 1000
        ), deleted AS (
            DELETE FROM fm.event_journal AS e
             USING doomed AS d
             WHERE e.id = d.id
            RETURNING e.id
        )
        SELECT max(id), count(*)::INTEGER
          INTO v_pruned_id, v_pruned_count
          FROM deleted;
        UPDATE fm.event_journal_watermark
           SET pruned_through_id = greatest(
                   pruned_through_id, coalesce(v_pruned_id, 0)
               ),
               retained_count = CASE
                   WHEN v_pruned_count < 1000 THEN 0
                   ELSE retained_count - v_pruned_count
               END
         WHERE organization_id = p_organization_id;
    END IF;

    v_id := nextval('fm.event_journal_id_seq');
    INSERT INTO fm.event_journal (
        id,
        organization_id, event_type, resource_kind, resource_id, job_id,
        device_ids, job_kind, user_id, payload, deduplication_key
    ) VALUES (
        v_id,
        p_organization_id, p_event_type, p_resource_kind, p_resource_id,
        p_job_id, coalesce(p_device_ids, ARRAY[]::VARCHAR[]), p_job_kind,
        p_user_id, coalesce(p_payload, '{}'::JSONB), p_deduplication_key
    )
    ;
    UPDATE fm.event_journal_watermark
       SET highwater_id = v_id,
           retained_count = retained_count + 1,
           updated_at = clock_timestamp()
     WHERE organization_id = p_organization_id;
    RETURN v_id;
END;
$$;

--------------DOWN
SET search_path TO public;

-- Restores the one-row trim; rows already trimmed stay trimmed.
CREATE OR REPLACE FUNCTION fm.fn_event_journal_insert(
    p_organization_id VARCHAR,
    p_event_type VARCHAR,
    p_resource_kind VARCHAR,
    p_resource_id VARCHAR,
    p_job_id VARCHAR,
    p_device_ids VARCHAR[],
    p_job_kind VARCHAR,
    p_user_id VARCHAR,
    p_payload JSONB,
    p_deduplication_key VARCHAR
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_id BIGINT;
    v_pruned_id BIGINT;
    v_retained_count INTEGER;
BEGIN
    IF p_organization_id IS NULL OR length(p_organization_id) > 160
        OR p_resource_id IS NULL OR length(p_resource_id) > 160
        OR p_event_type IS NULL OR length(p_event_type) > 120
        OR p_deduplication_key IS NOT NULL AND length(p_deduplication_key) > 240
        OR coalesce(cardinality(p_device_ids), 0) > 200
        OR jsonb_typeof(coalesce(p_payload, '{}'::JSONB)) IS DISTINCT FROM 'object'
        OR octet_length(coalesce(p_payload, '{}'::JSONB)::TEXT) > 4096 THEN
        RAISE EXCEPTION 'event journal input exceeds limits';
    END IF;

    INSERT INTO fm.event_journal_watermark (organization_id)
    VALUES (p_organization_id)
    ON CONFLICT (organization_id) DO NOTHING;

    -- This tenant row serializes ID allocation through commit. A later ID for
    -- the same tenant therefore cannot commit before an earlier ID.
    PERFORM 1
      FROM fm.event_journal_watermark
     WHERE organization_id = p_organization_id
     FOR UPDATE;

    IF p_deduplication_key IS NOT NULL THEN
        SELECT id INTO v_id
          FROM fm.event_journal
         WHERE organization_id = p_organization_id
           AND deduplication_key = p_deduplication_key;
        IF v_id IS NOT NULL THEN
            RETURN v_id;
        END IF;
    END IF;

    SELECT retained_count
      INTO STRICT v_retained_count
      FROM fm.event_journal_watermark
     WHERE organization_id = p_organization_id;
    IF v_retained_count >= 100000 THEN
        DELETE FROM fm.event_journal
         WHERE id = (
             SELECT id
               FROM fm.event_journal
              WHERE organization_id = p_organization_id
              ORDER BY id ASC
              LIMIT 1
         )
        RETURNING id INTO v_pruned_id;
        UPDATE fm.event_journal_watermark
           SET pruned_through_id = greatest(pruned_through_id, v_pruned_id),
               retained_count = retained_count - 1
         WHERE organization_id = p_organization_id;
    END IF;

    v_id := nextval('fm.event_journal_id_seq');
    INSERT INTO fm.event_journal (
        id,
        organization_id, event_type, resource_kind, resource_id, job_id,
        device_ids, job_kind, user_id, payload, deduplication_key
    ) VALUES (
        v_id,
        p_organization_id, p_event_type, p_resource_kind, p_resource_id,
        p_job_id, coalesce(p_device_ids, ARRAY[]::VARCHAR[]), p_job_kind,
        p_user_id, coalesce(p_payload, '{}'::JSONB), p_deduplication_key
    )
    ;
    UPDATE fm.event_journal_watermark
       SET highwater_id = v_id,
           retained_count = retained_count + 1,
           updated_at = clock_timestamp()
     WHERE organization_id = p_organization_id;
    RETURN v_id;
END;
$$;
