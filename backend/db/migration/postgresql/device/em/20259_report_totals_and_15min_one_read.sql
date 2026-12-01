--------------UP
-- One body serves the report totals and the per-channel 15-minute rows, so a priced query reads the window once; numeric sums keep row order out of the totals.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_report_stats_rollup_with_15min_by_channel(
    p_devices           INTEGER[],
    p_from              TIMESTAMP WITH TIME ZONE,
    p_to                TIMESTAMP WITH TIME ZONE,
    p_tags              VARCHAR(30)[],
    p_bucket            TEXT,
    p_per_device        BOOLEAN,
    p_limit             INTEGER,
    p_offset            INTEGER,
    p_commodity         TEXT,
    p_electrical_source TEXT,
    p_channel_tags      VARCHAR(30)[]
)
RETURNS TABLE (
    period    BOOLEAN,
    bucket    TIMESTAMP WITH TIME ZONE,
    device    INTEGER,
    channel   SMALLINT,
    tag       VARCHAR(30),
    energy_wh DOUBLE PRECISION,
    agg_value DOUBLE PRECISION,
    domain    VARCHAR(16)
)
LANGUAGE sql STABLE
AS $$
    -- A NULL tag list turns its part off; one part streams the read, as holding it would write it out.
    WITH src AS NOT MATERIALIZED (
        -- Plain || keeps the reader inlinable; a sub-select argument would block it.
        SELECT r.bucket, r.device, r.channel, r.tag, r.domain,
               r.sum_val, r.sample_count, r.min_val, r.max_val
        FROM device_em.fn_energy_15min_rows(p_devices, p_from, p_to, p_tags || p_channel_tags) r
        WHERE (p_commodity IS NULL OR r.commodity = p_commodity)
          AND (p_electrical_source IS NULL OR r.electrical_source IS NOT DISTINCT FROM p_electrical_source)
    ), held AS MATERIALIZED (
        SELECT * FROM src WHERE p_tags IS NOT NULL AND p_channel_tags IS NOT NULL
    ), s AS NOT MATERIALIZED (
        SELECT * FROM held
        UNION ALL
        SELECT * FROM src WHERE p_tags IS NULL OR p_channel_tags IS NULL
    ), totals AS (
        SELECT time_bucket(p_bucket::interval, s.bucket) AS bucket,
               CASE WHEN p_per_device THEN s.device ELSE 0 END AS device, s.tag,
               CASE device_em.fn_stats_tag_aggregation(s.tag)
                   WHEN 'sum' THEN CAST(SUM(s.sum_val::NUMERIC) AS DOUBLE PRECISION)
                   WHEN 'min' THEN CAST(MIN(s.min_val) AS DOUBLE PRECISION)
                   WHEN 'max' THEN CAST(MAX(s.max_val) AS DOUBLE PRECISION)
                   ELSE CAST(SUM(s.sum_val::NUMERIC) / NULLIF(SUM(s.sample_count), 0) AS DOUBLE PRECISION)
               END AS agg_value,
               s.domain
        FROM s
        WHERE p_channel_tags IS NULL OR s.tag = ANY(p_tags)
        GROUP BY 1, 2, 3, s.domain
        ORDER BY 1, 2, 3, s.domain
        OFFSET COALESCE(p_offset, 0)
        LIMIT p_limit
    ), channels AS (
        SELECT s.bucket, s.device, s.channel, s.tag,
               CAST(SUM(s.sum_val::NUMERIC) AS DOUBLE PRECISION) AS energy_wh
        FROM s
        WHERE p_tags IS NULL OR s.tag = ANY(p_channel_tags)
        GROUP BY s.bucket, s.device, s.channel, s.tag
        ORDER BY s.bucket, s.device, s.channel, s.tag
    )
    SELECT u.*
    FROM (
        -- The part gates sit outside the aggregates, so the planner drops a part that is off.
        SELECT TRUE AS period, t.bucket, t.device, NULL::SMALLINT AS channel, t.tag,
               NULL::DOUBLE PRECISION AS energy_wh, t.agg_value, t.domain
        FROM totals t
        WHERE p_tags IS NOT NULL
        UNION ALL
        SELECT FALSE, c.bucket, c.device, c.channel, c.tag, c.energy_wh,
               NULL::DOUBLE PRECISION, NULL::VARCHAR(16)
        FROM channels c
        WHERE p_channel_tags IS NOT NULL
    ) u
    -- Each part arrives sorted; with one part on, these keys fold to NULL and nothing is sorted again.
    ORDER BY CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.period END,
             CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.bucket END,
             CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.device END,
             CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.channel END,
             CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.tag END,
             CASE WHEN p_tags IS NOT NULL AND p_channel_tags IS NOT NULL THEN u.domain END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_report_stats_rollup_paged(
    p_devices integer[],
    p_from timestamp with time zone,
    p_to timestamp with time zone,
    p_tags character varying[],
    p_bucket text,
    p_per_device boolean DEFAULT true,
    p_limit integer DEFAULT NULL::integer,
    p_offset integer DEFAULT 0,
    p_commodity text DEFAULT NULL::text,
    p_electrical_source text DEFAULT NULL::text
)
RETURNS TABLE (
    bucket timestamp with time zone,
    device integer,
    tag character varying,
    agg_value double precision,
    domain character varying
)
LANGUAGE sql
STABLE
AS $function$
    SELECT r.bucket, r.device, r.tag, r.agg_value, r.domain
    FROM device_em.fn_report_stats_rollup_with_15min_by_channel(
        p_devices, p_from, p_to, p_tags, p_bucket, p_per_device, p_limit, p_offset,
        p_commodity, p_electrical_source, NULL) r;
$function$;

CREATE OR REPLACE FUNCTION device_em.fn_report_energy_15min_by_channel(
    p_devices INTEGER[],
    p_from TIMESTAMP WITH TIME ZONE,
    p_to TIMESTAMP WITH TIME ZONE,
    p_tags VARCHAR(30)[],
    p_commodity TEXT DEFAULT NULL,
    p_electrical_source TEXT DEFAULT NULL
)
RETURNS TABLE (
    bucket TIMESTAMP WITH TIME ZONE,
    device INTEGER,
    channel SMALLINT,
    tag VARCHAR(30),
    energy_wh DOUBLE PRECISION
)
LANGUAGE sql STABLE
AS $$
    SELECT r.bucket, r.device, r.channel, r.tag, r.energy_wh
    FROM device_em.fn_report_stats_rollup_with_15min_by_channel(
        p_devices, p_from, p_to, NULL, NULL, NULL, NULL, NULL,
        p_commodity, p_electrical_source, p_tags) r;
$$;

--------------DOWN
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_report_stats_rollup_paged(
    p_devices integer[],
    p_from timestamp with time zone,
    p_to timestamp with time zone,
    p_tags character varying[],
    p_bucket text,
    p_per_device boolean DEFAULT true,
    p_limit integer DEFAULT NULL::integer,
    p_offset integer DEFAULT 0,
    p_commodity text DEFAULT NULL::text,
    p_electrical_source text DEFAULT NULL::text
)
RETURNS TABLE (
    bucket timestamp with time zone,
    device integer,
    tag character varying,
    agg_value double precision,
    domain character varying
)
LANGUAGE plpgsql
STABLE
AS $function$
BEGIN
    RETURN QUERY
    SELECT time_bucket(p_bucket::interval, s.bucket), CASE WHEN p_per_device THEN s.device ELSE 0 END, s.tag,
        CASE device_em.fn_stats_tag_aggregation(s.tag)
            WHEN 'sum' THEN CAST(SUM(s.sum_val) AS DOUBLE PRECISION)
            WHEN 'min' THEN CAST(MIN(s.min_val) AS DOUBLE PRECISION)
            WHEN 'max' THEN CAST(MAX(s.max_val) AS DOUBLE PRECISION)
            ELSE CAST(SUM(s.sum_val) / NULLIF(SUM(s.sample_count), 0) AS DOUBLE PRECISION) END, s.domain
    FROM device_em.fn_energy_15min_rows(p_devices, p_from, p_to, p_tags) s
    WHERE (p_commodity IS NULL OR s.commodity = p_commodity)
      AND (p_electrical_source IS NULL OR s.electrical_source IS NOT DISTINCT FROM p_electrical_source)
    GROUP BY 1, 2, 3, s.domain
    ORDER BY 1, 2, 3, s.domain
    OFFSET COALESCE(p_offset, 0)
    LIMIT p_limit;
END; $function$;

CREATE OR REPLACE FUNCTION device_em.fn_report_energy_15min_by_channel(
    p_devices INTEGER[],
    p_from TIMESTAMP WITH TIME ZONE,
    p_to TIMESTAMP WITH TIME ZONE,
    p_tags VARCHAR(30)[],
    p_commodity TEXT DEFAULT NULL,
    p_electrical_source TEXT DEFAULT NULL
)
RETURNS TABLE (
    bucket TIMESTAMP WITH TIME ZONE,
    device INTEGER,
    channel SMALLINT,
    tag VARCHAR(30),
    energy_wh DOUBLE PRECISION
)
LANGUAGE sql STABLE
AS $$
    SELECT s.bucket, s.device, s.channel, s.tag, SUM(s.sum_val)
    FROM device_em.fn_energy_15min_rows(p_devices, p_from, p_to, p_tags) s
    WHERE (p_commodity IS NULL OR s.commodity = p_commodity)
      AND (
          p_electrical_source IS NULL
          OR s.electrical_source IS NOT DISTINCT FROM p_electrical_source
      )
    GROUP BY s.bucket, s.device, s.channel, s.tag
    ORDER BY s.bucket, s.device, s.channel, s.tag;
$$;

DROP FUNCTION IF EXISTS device_em.fn_report_stats_rollup_with_15min_by_channel(
    INTEGER[], TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE, VARCHAR(30)[], TEXT, BOOLEAN,
    INTEGER, INTEGER, TEXT, TEXT, VARCHAR(30)[]
);
