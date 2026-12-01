--------------UP
-- Rows before the earliest rebuilt bucket skip the rebuilt-key check; later rows probe one hash of the rebuilt keys.
SET search_path TO device_em, public;

-- Open EM blocks and queued keys come from raw, by one rule (fn_em_unrolled_keys).
CREATE OR REPLACE FUNCTION device_em.fn_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH unrolled AS MATERIALIZED (
        SELECT * FROM device_em.fn_em_unrolled_keys(p_devices, p_from, p_to, p_tags)
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, FALSE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.device = r.device AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.energy_15min e
     WHERE e.device = ANY(p_devices) AND e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM device_em.fn_represented_energy_sources(p_devices, p_devices) r
            WHERE r.source_device = e.device AND r.source_channel = COALESCE(e.channel, 0)
              AND e.bucket >= r.effective_from AND e.bucket < r.effective_until
              AND device_em.fn_projection_field_covers(r.projection_field, e.tag))
       -- NOT IN is exact: the COALESCE values fit neither phase VARCHAR(1) nor channel SMALLINT, so no key is NULL.
       AND (e.bucket < (SELECT min(x.bucket) FROM records x)
            OR (e.bucket, e.device, e.tag, e.domain, COALESCE(e.phase::text, '--'), COALESCE(e.channel::int, 65536)) NOT IN (
                SELECT x.bucket, x.device, x.tag, x.domain, COALESCE(x.phase::text, '--'), COALESCE(x.channel::int, 65536)
                  FROM records x))
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;

--------------DOWN
SET search_path TO device_em, public;

-- Open EM blocks and queued keys come from raw, by one rule (fn_em_unrolled_keys).
CREATE OR REPLACE FUNCTION device_em.fn_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH unrolled AS MATERIALIZED (
        SELECT * FROM device_em.fn_em_unrolled_keys(p_devices, p_from, p_to, p_tags)
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, FALSE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.device = r.device AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.energy_15min e
     WHERE e.device = ANY(p_devices) AND e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM device_em.fn_represented_energy_sources(p_devices, p_devices) r
            WHERE r.source_device = e.device AND r.source_channel = COALESCE(e.channel, 0)
              AND e.bucket >= r.effective_from AND e.bucket < r.effective_until
              AND device_em.fn_projection_field_covers(r.projection_field, e.tag))
       AND NOT EXISTS (
           SELECT 1 FROM records x
            WHERE x.bucket = e.bucket AND x.device = e.device AND x.tag = e.tag
              AND x.domain = e.domain AND x.phase IS NOT DISTINCT FROM e.phase
              AND x.channel IS NOT DISTINCT FROM e.channel)
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;
