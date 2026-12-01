--------------UP
SET search_path TO public;

-- Current location of each given subject, in one read. Subjects are resolved
-- the way the write path stores them, so a device or entity id finds the same
-- row; unassigned subjects are absent from the result. Subjects are resolved
-- first and joined by equality, so the planner can use the by-device indexes
-- instead of resolving every subject against every stored row. An unknown
-- device is absent too; the write path still refuses it.
CREATE OR REPLACE FUNCTION organization.fn_location_assignments_for_subjects(
    p_organization_id VARCHAR,
    p_subject_types   VARCHAR[],
    p_subject_ids     VARCHAR[]
)
RETURNS TABLE (
    subject_type VARCHAR,
    subject_id   VARCHAR,
    location_id  INTEGER
)
LANGUAGE sql
STABLE
AS $$
    WITH input AS (
        SELECT i.subject_type, i.subject_id
          FROM unnest(p_subject_types, p_subject_ids)
               AS i(subject_type, subject_id)
    ), resolved AS MATERIALIZED (
        -- Devices resolve in one join, as fn_resolve_device_id does per row.
        SELECT i.subject_type, i.subject_id AS input_id, dl.id AS device_id,
               NULL::VARCHAR AS subject_id, NULL::VARCHAR AS entity_suffix
          FROM input i
          JOIN device.list dl
            ON dl.organization_id = p_organization_id
           AND dl.external_id = i.subject_id
         WHERE i.subject_type = 'device'
        UNION ALL
        SELECT i.subject_type, i.subject_id, ref.device_id,
               ref.subject_id, ref.entity_suffix
          FROM input i
         CROSS JOIN LATERAL organization.fn_normalize_subject_reference(
               p_organization_id, i.subject_type, i.subject_id
         ) ref
         WHERE i.subject_type <> 'device'
    )
    SELECT r.subject_type::VARCHAR, r.input_id::VARCHAR, la.location_id
      FROM resolved r
      JOIN organization.location_assignments la
        ON la.organization_id = p_organization_id
       AND la.device_id = r.device_id
       AND la.subject_type = r.subject_type
       AND la.entity_suffix IS NOT DISTINCT FROM r.entity_suffix
    UNION ALL
    SELECT r.subject_type::VARCHAR, r.input_id::VARCHAR, la.location_id
      FROM resolved r
      JOIN organization.location_assignments la
        ON la.organization_id = p_organization_id
       AND la.device_id IS NULL
       AND la.subject_type = r.subject_type
       AND la.subject_id = r.subject_id
     WHERE r.device_id IS NULL;
$$;

--------------DOWN
SET search_path TO public;

DROP FUNCTION IF EXISTS organization.fn_location_assignments_for_subjects(
    VARCHAR, VARCHAR[], VARCHAR[]
);
