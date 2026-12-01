--------------UP
-- The readers take the retention horizon once per statement; a per-row call runs nested SQL each time.
SET search_path TO device_em, public;

-- Where each EM channel's blocks are still open: from its close cursor (else its watermark block), never below the fold edge.
CREATE OR REPLACE FUNCTION device_em.fn_em_open_from(p_devices INT[])
RETURNS TABLE (device INT, channel SMALLINT, open_from TIMESTAMPTZ)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel::SMALLINT,
           GREATEST(COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created))),
                    time_bucket(INTERVAL '15 min', (SELECT device_em.fn_stats_retention_horizon())))
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND (s.closed_to IS NOT NULL OR s.created IS NOT NULL);
$$;

-- Keys the blocks do not hold yet, read from raw: open EM blocks and queued rollup keys, each key once.
CREATE OR REPLACE FUNCTION device_em.fn_em_unrolled_keys(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket  TIMESTAMPTZ,
    device  INT,
    tag     VARCHAR(30),
    domain  VARCHAR(16),
    phase   VARCHAR(1),
    channel SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel
      FROM device_em.rollup_dirty d
     WHERE d.device = ANY(p_devices)
       AND d.tag = ANY(p_tags)
       AND d.bucket >= p_from
       AND d.bucket < p_to
       AND d.blocked_at IS NULL
       AND d.bucket >= COALESCE((SELECT device_em.fn_stats_retention_horizon()), '-infinity')
    UNION
    SELECT time_bucket(INTERVAL '15 min', x.ts), x.device, x.tag, x.domain, x.phase, x.channel
      FROM device_em.fn_em_open_from(p_devices) o
     CROSS JOIN LATERAL (
         SELECT st.ts, st.device, st.tag, st.domain, st.phase, st.channel
           FROM device_em.stats st
          WHERE st.device = o.device
            AND st.ts >= GREATEST(o.open_from, p_from)
            AND st.ts < p_to
            AND st.channel = o.channel
            AND st.tag = ANY(p_tags)
            AND st.source = 'em_sync'
         OFFSET 0
     ) x
     WHERE time_bucket(INTERVAL '15 min', x.ts) >= p_from;
$$;

--------------DOWN
SET search_path TO device_em, public;

-- Where each EM channel's blocks are still open: from its close cursor (else its watermark block), never below the fold edge.
CREATE OR REPLACE FUNCTION device_em.fn_em_open_from(p_devices INT[])
RETURNS TABLE (device INT, channel SMALLINT, open_from TIMESTAMPTZ)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel::SMALLINT,
           GREATEST(COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created))),
                    time_bucket(INTERVAL '15 min', device_em.fn_stats_retention_horizon()))
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND (s.closed_to IS NOT NULL OR s.created IS NOT NULL);
$$;

-- Keys the blocks do not hold yet, read from raw: open EM blocks and queued rollup keys, each key once.
CREATE OR REPLACE FUNCTION device_em.fn_em_unrolled_keys(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket  TIMESTAMPTZ,
    device  INT,
    tag     VARCHAR(30),
    domain  VARCHAR(16),
    phase   VARCHAR(1),
    channel SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel
      FROM device_em.rollup_dirty d
     WHERE d.device = ANY(p_devices)
       AND d.tag = ANY(p_tags)
       AND d.bucket >= p_from
       AND d.bucket < p_to
       AND d.blocked_at IS NULL
       AND d.bucket >= COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
    UNION
    SELECT time_bucket(INTERVAL '15 min', x.ts), x.device, x.tag, x.domain, x.phase, x.channel
      FROM device_em.fn_em_open_from(p_devices) o
     CROSS JOIN LATERAL (
         SELECT st.ts, st.device, st.tag, st.domain, st.phase, st.channel
           FROM device_em.stats st
          WHERE st.device = o.device
            AND st.ts >= GREATEST(o.open_from, p_from)
            AND st.ts < p_to
            AND st.channel = o.channel
            AND st.tag = ANY(p_tags)
            AND st.source = 'em_sync'
         OFFSET 0
     ) x
     WHERE time_bucket(INTERVAL '15 min', x.ts) >= p_from;
$$;
