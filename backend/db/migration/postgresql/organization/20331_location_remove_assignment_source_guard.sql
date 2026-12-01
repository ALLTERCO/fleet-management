--------------UP
-- An unassign is authorized against the subject's current location, read
-- before the delete. p_allowed_source_ids carries that checked set into the
-- delete: a row moved elsewhere meanwhile is kept and the call fails. NULL
-- means no restriction. The default keeps a process started before this
-- migration working.

-- LINT-IGNORE: additive-only -- retained for the reversible replacement.
ALTER FUNCTION organization.fn_location_remove_assignment(
    VARCHAR, VARCHAR, VARCHAR
) RENAME TO fn_location_remove_assignment_v7334;

CREATE FUNCTION organization.fn_location_remove_assignment(
    p_organization_id    VARCHAR,
    p_subject_type       VARCHAR,
    p_subject_id         VARCHAR,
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
    v_removed INTEGER;
BEGIN
    -- Read Committed: a row moved by a concurrent transaction is rechecked
    -- against this WHERE on its new version, so it is not deleted.
    RETURN QUERY
    WITH normalized AS (
        SELECT * FROM organization.fn_try_normalize_subject_reference(
            p_organization_id, p_subject_type, p_subject_id
        )
    ), deleted AS (
        DELETE FROM organization.location_assignments la
        USING normalized n
         WHERE la.organization_id = p_organization_id
           AND la.subject_type = p_subject_type
           AND la.subject_id IS NOT DISTINCT FROM n.subject_id
           AND la.device_id IS NOT DISTINCT FROM n.device_id
           AND la.entity_suffix IS NOT DISTINCT FROM n.entity_suffix
           AND (p_allowed_source_ids IS NULL
                OR la.location_id = ANY(p_allowed_source_ids))
        RETURNING la.organization_id, la.subject_type, la.subject_id,
                  la.device_id, la.entity_suffix, la.location_id,
                  la.created_at, la.updated_at
    )
    SELECT d.organization_id,
           d.subject_type,
           CASE
               WHEN d.subject_type = 'device' THEN dl.external_id
               WHEN d.subject_type = 'entity' AND d.device_id IS NOT NULL
                   THEN d.device_id::TEXT || '_' || d.entity_suffix
               ELSE d.subject_id
           END::VARCHAR,
           d.location_id, d.created_at, d.updated_at
      FROM deleted d
      LEFT JOIN device.list dl ON dl.id = d.device_id;
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    -- Nothing deleted but the subject is still assigned: it left the checked set.
    IF v_removed = 0 AND p_allowed_source_ids IS NOT NULL AND EXISTS (
        SELECT 1
          FROM organization.location_assignments la
          JOIN organization.fn_try_normalize_subject_reference(
                   p_organization_id, p_subject_type, p_subject_id
               ) n
            ON la.subject_id IS NOT DISTINCT FROM n.subject_id
           AND la.device_id IS NOT DISTINCT FROM n.device_id
           AND la.entity_suffix IS NOT DISTINCT FROM n.entity_suffix
         WHERE la.organization_id = p_organization_id
           AND la.subject_type = p_subject_type
    ) THEN
        RAISE EXCEPTION 'subject left the reviewed source locations'
            USING ERRCODE = '55000', DETAIL = 'ResourceConflict';
    END IF;
END;
$$;

--------------DOWN
-- LINT-IGNORE: additive-only -- restores the preceding function definition.
DROP FUNCTION IF EXISTS organization.fn_location_remove_assignment(
    VARCHAR, VARCHAR, VARCHAR, INTEGER[]
);
ALTER FUNCTION organization.fn_location_remove_assignment_v7334(
    VARCHAR, VARCHAR, VARCHAR
)
    -- LINT-IGNORE: additive-only
    RENAME TO fn_location_remove_assignment;
