--------------UP
-- A move is authorized against the subjects' source locations, read before the
-- write. p_allowed_source_ids carries that reviewed set into the upsert: a row
-- whose current location is neither the target nor reviewed is locked but not
-- updated, and the whole call fails. NULL means the caller may edit every
-- location. The default keeps a process started before this migration working.

-- LINT-IGNORE: additive-only -- retained for the reversible replacement.
ALTER FUNCTION organization.fn_location_set_assignment(
    VARCHAR, VARCHAR, VARCHAR, INTEGER
) RENAME TO fn_location_set_assignment_v7223;

CREATE FUNCTION organization.fn_location_set_assignment(
    p_organization_id    VARCHAR,
    p_subject_type       VARCHAR,
    p_subject_id         VARCHAR,
    p_location_id        INTEGER,
    p_allowed_source_ids INTEGER[] DEFAULT NULL
)
RETURNS TABLE (
    organization_id VARCHAR,
    subject_type VARCHAR,
    subject_id VARCHAR,
    location_id INTEGER,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_written INTEGER;
BEGIN
    PERFORM organization.fn_profile_ensure(p_organization_id);
    IF NOT EXISTS (
        SELECT 1 FROM organization.locations l
         WHERE l.id = p_location_id
           AND l.organization_id = p_organization_id
    ) THEN
        RAISE EXCEPTION 'location_id % not found in organization %',
            p_location_id, p_organization_id USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH normalized AS (
        SELECT * FROM organization.fn_normalize_subject_reference(
            p_organization_id, p_subject_type, p_subject_id
        )
    ), changed AS (
        INSERT INTO organization.location_assignments AS la (
            organization_id, subject_type, subject_id,
            device_id, entity_suffix, location_id
        )
        SELECT p_organization_id, p_subject_type, n.subject_id,
               n.device_id, n.entity_suffix, p_location_id
          FROM normalized n
        ON CONFLICT ON CONSTRAINT location_assignment_pk
        DO UPDATE SET location_id = EXCLUDED.location_id, updated_at = now()
         WHERE p_allowed_source_ids IS NULL
            OR la.location_id = EXCLUDED.location_id
            OR la.location_id = ANY(p_allowed_source_ids)
        RETURNING la.organization_id, la.subject_type, la.subject_id,
                  la.device_id, la.entity_suffix, la.location_id,
                  la.created_at, la.updated_at
    )
    SELECT c.organization_id,
           c.subject_type,
           CASE
               WHEN c.subject_type = 'device' THEN dl.external_id
               WHEN c.subject_type = 'entity' AND c.device_id IS NOT NULL
                   THEN c.device_id::TEXT || '_' || c.entity_suffix
               ELSE c.subject_id
           END::VARCHAR,
           c.location_id, c.created_at, c.updated_at
      FROM changed c
      LEFT JOIN device.list dl ON dl.id = c.device_id;
    GET DIAGNOSTICS v_written = ROW_COUNT;
    IF v_written = 0 THEN
        RAISE EXCEPTION 'subject left the reviewed source locations'
            USING ERRCODE = '55000', DETAIL = 'ResourceConflict';
    END IF;
END;
$$;

-- LINT-IGNORE: additive-only -- retained for the reversible replacement.
ALTER FUNCTION organization.fn_location_set_assignment_batch(
    VARCHAR, INTEGER, VARCHAR[], VARCHAR[]
) RENAME TO fn_location_set_assignment_batch_v7223;

CREATE FUNCTION organization.fn_location_set_assignment_batch(
    p_organization_id    VARCHAR,
    p_location_id        INTEGER,
    p_subject_types      VARCHAR[],
    p_subject_ids        VARCHAR[],
    p_allowed_source_ids INTEGER[] DEFAULT NULL
)
RETURNS TABLE (
    organization_id VARCHAR,
    subject_type VARCHAR,
    subject_id VARCHAR,
    location_id INTEGER,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_written INTEGER;
BEGIN
    IF array_length(p_subject_types, 1) IS DISTINCT FROM array_length(p_subject_ids, 1) THEN
        RAISE EXCEPTION 'subject_types/subject_ids length mismatch'
            USING ERRCODE = '22023';
    END IF;
    PERFORM organization.fn_profile_ensure(p_organization_id);
    IF NOT EXISTS (
        SELECT 1 FROM organization.locations l
         WHERE l.id = p_location_id
           AND l.organization_id = p_organization_id
    ) THEN
        RAISE EXCEPTION 'location_id % not found in organization %',
            p_location_id, p_organization_id USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH normalized AS (
        SELECT input.subject_type,
               ref.device_id,
               ref.subject_id,
               ref.entity_suffix
          FROM unnest(p_subject_types, p_subject_ids)
               AS input(subject_type, subject_id)
          CROSS JOIN LATERAL organization.fn_normalize_subject_reference(
              p_organization_id, input.subject_type, input.subject_id
          ) ref
    ), changed AS (
        INSERT INTO organization.location_assignments AS la (
            organization_id, subject_type, subject_id,
            device_id, entity_suffix, location_id
        )
        SELECT p_organization_id, n.subject_type, n.subject_id,
               n.device_id, n.entity_suffix, p_location_id
          FROM normalized n
        ON CONFLICT ON CONSTRAINT location_assignment_pk
        DO UPDATE SET location_id = EXCLUDED.location_id, updated_at = now()
         WHERE p_allowed_source_ids IS NULL
            OR la.location_id = EXCLUDED.location_id
            OR la.location_id = ANY(p_allowed_source_ids)
        RETURNING la.organization_id, la.subject_type, la.subject_id,
                  la.device_id, la.entity_suffix, la.location_id,
                  la.created_at, la.updated_at
    )
    SELECT c.organization_id,
           c.subject_type,
           CASE
               WHEN c.subject_type = 'device' THEN dl.external_id
               WHEN c.subject_type = 'entity' AND c.device_id IS NOT NULL
                   THEN c.device_id::TEXT || '_' || c.entity_suffix
               ELSE c.subject_id
           END::VARCHAR,
           c.location_id, c.created_at, c.updated_at
      FROM changed c
      LEFT JOIN device.list dl ON dl.id = c.device_id;
    -- Each input resolves to exactly one row, so a shortfall is a refused move.
    GET DIAGNOSTICS v_written = ROW_COUNT;
    IF v_written < COALESCE(cardinality(p_subject_ids), 0) THEN
        RAISE EXCEPTION 'subject left the reviewed source locations'
            USING ERRCODE = '55000', DETAIL = 'ResourceConflict';
    END IF;
END;
$$;

-- LINT-IGNORE: additive-only -- retained for the reversible replacement.
ALTER FUNCTION organization.fn_location_configure_device_assignment(
    VARCHAR, INTEGER, VARCHAR, VARCHAR[], BOOLEAN, VARCHAR
) RENAME TO fn_location_configure_device_assignment_v7379;

CREATE FUNCTION organization.fn_location_configure_device_assignment(
    p_organization_id      VARCHAR,
    p_location_id          INTEGER,
    p_shelly_id            VARCHAR,
    p_selected_entity_keys VARCHAR[],
    p_update_catalog_kind  BOOLEAN,
    p_catalog_kind         VARCHAR,
    p_allowed_source_ids   INTEGER[] DEFAULT NULL
)
RETURNS TABLE (
    organization_id VARCHAR,
    location_id INTEGER,
    shelly_id VARCHAR,
    selected_entity_keys VARCHAR[],
    catalog_kind VARCHAR,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_device_id INTEGER;
    v_entity_keys VARCHAR[];
    v_written INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM organization.locations location_row
         WHERE location_row.organization_id = p_organization_id
           AND location_row.id = p_location_id
    ) THEN
        RAISE EXCEPTION 'location_id % not found in organization %',
            p_location_id, p_organization_id USING ERRCODE = '22023';
    END IF;

    SELECT device_row.id
      INTO v_device_id
      FROM device.list device_row
     WHERE device_row.organization_id = p_organization_id
       AND device_row.external_id = p_shelly_id
     FOR UPDATE;
    IF v_device_id IS NULL THEN
        RAISE EXCEPTION 'device % not found in organization %',
            p_shelly_id, p_organization_id USING ERRCODE = '22023';
    END IF;

    IF p_selected_entity_keys IS NOT NULL THEN
        SELECT COALESCE(
                   array_agg(DISTINCT btrim(entity_key) ORDER BY btrim(entity_key)),
                   ARRAY[]::VARCHAR[]
               )
          INTO v_entity_keys
          FROM unnest(p_selected_entity_keys) entity_key
         WHERE btrim(entity_key) <> '';
    END IF;

    IF p_update_catalog_kind THEN
        UPDATE device.list AS device_row
           SET catalog_kind = p_catalog_kind,
               updated = CURRENT_TIMESTAMP
         WHERE device_row.organization_id = p_organization_id
           AND device_row.id = v_device_id;
    END IF;

    RETURN QUERY
    WITH configured AS (
        INSERT INTO organization.location_assignments AS assignment (
            organization_id,
            subject_type,
            subject_id,
            device_id,
            entity_suffix,
            location_id,
            selected_entity_keys
        ) VALUES (
            p_organization_id,
            'device',
            NULL,
            v_device_id,
            NULL,
            p_location_id,
            v_entity_keys
        )
        ON CONFLICT ON CONSTRAINT location_assignment_pk
        DO UPDATE SET
            location_id = EXCLUDED.location_id,
            selected_entity_keys = EXCLUDED.selected_entity_keys,
            updated_at = CURRENT_TIMESTAMP
         WHERE p_allowed_source_ids IS NULL
            OR assignment.location_id = EXCLUDED.location_id
            OR assignment.location_id = ANY(p_allowed_source_ids)
        RETURNING assignment.organization_id,
                  assignment.location_id,
                  assignment.device_id,
                  assignment.selected_entity_keys,
                  assignment.created_at,
                  assignment.updated_at
    )
    SELECT configured.organization_id,
           configured.location_id,
           device_row.external_id,
           configured.selected_entity_keys,
           device_row.catalog_kind::VARCHAR,
           configured.created_at,
           configured.updated_at
      FROM configured
      JOIN device.list device_row ON device_row.id = configured.device_id;
    -- The raise also rolls back the catalog kind written above.
    GET DIAGNOSTICS v_written = ROW_COUNT;
    IF v_written = 0 THEN
        RAISE EXCEPTION 'device left the reviewed source locations'
            USING ERRCODE = '55000', DETAIL = 'ResourceConflict';
    END IF;
END;
$$;

--------------DOWN
-- LINT-IGNORE: additive-only -- restores the preceding function definitions.
DROP FUNCTION IF EXISTS organization.fn_location_set_assignment(
    VARCHAR, VARCHAR, VARCHAR, INTEGER, INTEGER[]
);
ALTER FUNCTION organization.fn_location_set_assignment_v7223(
    VARCHAR, VARCHAR, VARCHAR, INTEGER
)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_location_set_assignment;

-- LINT-IGNORE: additive-only
DROP FUNCTION IF EXISTS organization.fn_location_set_assignment_batch(
    VARCHAR, INTEGER, VARCHAR[], VARCHAR[], INTEGER[]
);
ALTER FUNCTION organization.fn_location_set_assignment_batch_v7223(
    VARCHAR, INTEGER, VARCHAR[], VARCHAR[]
)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_location_set_assignment_batch;

-- LINT-IGNORE: additive-only
DROP FUNCTION IF EXISTS organization.fn_location_configure_device_assignment(
    VARCHAR, INTEGER, VARCHAR, VARCHAR[], BOOLEAN, VARCHAR, INTEGER[]
);
ALTER FUNCTION organization.fn_location_configure_device_assignment_v7379(
    VARCHAR, INTEGER, VARCHAR, VARCHAR[], BOOLEAN, VARCHAR
)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_location_configure_device_assignment;
