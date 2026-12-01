--------------UP
-- Live rows have no sync metadata, so they never enter its aggregates.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_rollup_bucket_values(
    p_ts     TIMESTAMPTZ[],
    p_val    REAL[],
    p_source VARCHAR(16)[],
    p_period INT[],
    p_from   TIMESTAMPTZ,
    p_to     TIMESTAMPTZ
)
RETURNS TABLE (
    sum_val       DOUBLE PRECISION,
    sample_count  BIGINT,
    min_val       DOUBLE PRECISION,
    max_val       DOUBLE PRECISION,
    input_source  TEXT,
    conflict      BOOLEAN,
    single_source BOOLEAN,
    full_sync     BOOLEAN,
    minute_mask   INT,
    minute_vals   REAL[]
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH raw AS (
        SELECT r.ts, r.val, r.source, r.sample_period
          FROM unnest(p_ts, p_val, p_source, p_period) AS r(ts, val, source, sample_period)
    ), chosen AS (
        SELECT * FROM raw
        WHERE source='em_sync' OR NOT EXISTS (SELECT 1 FROM raw WHERE source='em_sync')
    ), readings AS (
        SELECT ts, min(val::double precision) AS val, max(sample_period) AS period,
               bool_or(source='em_sync') AS synced,
               count(DISTINCT val) > 1 OR count(DISTINCT sample_period) > 1
                 OR bool_or(val IS NULL OR val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)) AS conflict
        FROM chosen GROUP BY ts
    )
    SELECT sum(val ORDER BY ts), count(*), min(val), max(val),
           CASE WHEN bool_or(synced) THEN 'em_sync' ELSE 'live' END,
           COALESCE(bool_or(conflict), false),
           (SELECT bool_and(source='em_sync' AND source IS NOT NULL)
                OR bool_and(source='live' AND source IS NOT NULL) FROM raw),
           COALESCE(
               bool_and(synced AND period IS NOT NULL)
               AND sum(period::bigint)=EXTRACT(EPOCH FROM p_to-p_from)
               AND range_agg(tstzrange(ts, ts + period * INTERVAL '1 second', '[)')) FILTER (WHERE synced)
                   = tstzmultirange(tstzrange(p_from, p_to, '[)')),
               false
           ),
           -- A live block has no meter minutes, so it carries no mask.
           CASE WHEN bool_or(synced) THEN COALESCE(bit_or(device_em.fn_em_minute_bits(ts, period, p_from)) FILTER (WHERE synced), 0) END,
           -- Each minute's value in this same pass: a subquery per minute re-read the readings 15 times.
           CASE WHEN bool_or(synced) THEN ARRAY[
               min(val) FILTER (WHERE synced AND ts >= p_from                        AND ts < p_from + INTERVAL '1 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '1 min'  AND ts < p_from + INTERVAL '2 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '2 min'  AND ts < p_from + INTERVAL '3 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '3 min'  AND ts < p_from + INTERVAL '4 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '4 min'  AND ts < p_from + INTERVAL '5 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '5 min'  AND ts < p_from + INTERVAL '6 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '6 min'  AND ts < p_from + INTERVAL '7 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '7 min'  AND ts < p_from + INTERVAL '8 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '8 min'  AND ts < p_from + INTERVAL '9 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '9 min'  AND ts < p_from + INTERVAL '10 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '10 min' AND ts < p_from + INTERVAL '11 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '11 min' AND ts < p_from + INTERVAL '12 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '12 min' AND ts < p_from + INTERVAL '13 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '13 min' AND ts < p_from + INTERVAL '14 min'),
               min(val) FILTER (WHERE synced AND ts >= p_from + INTERVAL '14 min' AND ts < p_from + INTERVAL '15 min')
           ]::REAL[] END
    FROM readings;
$$;

--------------DOWN
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_rollup_bucket_values(
    p_ts     TIMESTAMPTZ[],
    p_val    REAL[],
    p_source VARCHAR(16)[],
    p_period INT[],
    p_from   TIMESTAMPTZ,
    p_to     TIMESTAMPTZ
)
RETURNS TABLE (
    sum_val       DOUBLE PRECISION,
    sample_count  BIGINT,
    min_val       DOUBLE PRECISION,
    max_val       DOUBLE PRECISION,
    input_source  TEXT,
    conflict      BOOLEAN,
    single_source BOOLEAN,
    full_sync     BOOLEAN,
    minute_mask   INT,
    minute_vals   REAL[]
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH raw AS (
        SELECT r.ts, r.val, r.source, r.sample_period
          FROM unnest(p_ts, p_val, p_source, p_period) AS r(ts, val, source, sample_period)
    ), chosen AS (
        SELECT * FROM raw
        WHERE source='em_sync' OR NOT EXISTS (SELECT 1 FROM raw WHERE source='em_sync')
    ), readings AS (
        SELECT ts, min(val::double precision) AS val, max(sample_period) AS period,
               bool_or(source='em_sync') AS synced,
               count(DISTINCT val) > 1 OR count(DISTINCT sample_period) > 1
                 OR bool_or(val IS NULL OR val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)) AS conflict
        FROM chosen GROUP BY ts
    )
    SELECT sum(val ORDER BY ts), count(*), min(val), max(val),
           CASE WHEN bool_or(synced) THEN 'em_sync' ELSE 'live' END,
           COALESCE(bool_or(conflict), false),
           (SELECT bool_and(source='em_sync' AND source IS NOT NULL)
                OR bool_and(source='live' AND source IS NOT NULL) FROM raw),
           COALESCE(
               bool_and(synced AND period IS NOT NULL)
               AND sum(period::bigint)=EXTRACT(EPOCH FROM p_to-p_from)
               AND range_agg(tstzrange(ts, ts + period * INTERVAL '1 second', '[)'))
                   = tstzmultirange(tstzrange(p_from, p_to, '[)')),
               false
           ),
           -- A live block has no meter minutes, so it carries no mask.
           CASE WHEN bool_or(synced) THEN COALESCE(bit_or(device_em.fn_em_minute_bits(ts, period, p_from)), 0) END,
           -- Each minute's value in this same pass: a subquery per minute re-read the readings 15 times.
           CASE WHEN bool_or(synced) THEN ARRAY[
               min(val) FILTER (WHERE ts >= p_from                        AND ts < p_from + INTERVAL '1 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '1 min'  AND ts < p_from + INTERVAL '2 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '2 min'  AND ts < p_from + INTERVAL '3 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '3 min'  AND ts < p_from + INTERVAL '4 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '4 min'  AND ts < p_from + INTERVAL '5 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '5 min'  AND ts < p_from + INTERVAL '6 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '6 min'  AND ts < p_from + INTERVAL '7 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '7 min'  AND ts < p_from + INTERVAL '8 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '8 min'  AND ts < p_from + INTERVAL '9 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '9 min'  AND ts < p_from + INTERVAL '10 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '10 min' AND ts < p_from + INTERVAL '11 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '11 min' AND ts < p_from + INTERVAL '12 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '12 min' AND ts < p_from + INTERVAL '13 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '13 min' AND ts < p_from + INTERVAL '14 min'),
               min(val) FILTER (WHERE ts >= p_from + INTERVAL '14 min' AND ts < p_from + INTERVAL '15 min')
           ]::REAL[] END
    FROM readings;
$$;
