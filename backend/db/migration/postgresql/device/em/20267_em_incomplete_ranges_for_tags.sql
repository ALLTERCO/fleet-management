--------------UP
-- The tag rule runs in SQL, so a capped read returns one page and the exact count instead of every open range.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_em_incomplete_ranges_for_tags(
    p_devices  INT[],
    p_from     TIMESTAMP WITH TIME ZONE,
    p_to       TIMESTAMP WITH TIME ZONE,
    p_tags     VARCHAR(30)[],
    p_reads_em BOOLEAN,
    p_limit    INT
)
RETURNS TABLE (
    device      INT,
    channel     INT,
    kind        VARCHAR(24),
    tag         VARCHAR(30),
    range_from  TIMESTAMP WITH TIME ZONE,
    range_to    TIMESTAMP WITH TIME ZONE,
    expected_wh DOUBLE PRECISION,
    stored_wh   DOUBLE PRECISION,
    total_count BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT r.device, r.channel, r.kind, r.tag, r.range_from, r.range_to,
           r.expected_wh, r.stored_wh, count(*) OVER () AS total_count
      FROM device_em.em_incomplete_range r
     WHERE r.device = ANY(p_devices)
       AND r.resolved_at IS NULL
       AND r.range_from < p_to
       AND r.range_to > p_from
       -- The same rule as rangeMatchesTags: a missing record lacks every EM field.
       AND CASE WHEN r.kind = 'missing_records' THEN p_reads_em ELSE r.tag = ANY(p_tags) END
     ORDER BY r.device, r.range_from
     LIMIT CASE WHEN p_limit IS NULL THEN NULL ELSE GREATEST(p_limit, 0) END;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_em_incomplete_ranges_for_tags(INT[], TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR(30)[], BOOLEAN, INT);
