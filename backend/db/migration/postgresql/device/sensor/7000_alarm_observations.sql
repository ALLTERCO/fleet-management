--------------UP
SET search_path TO public;

-- Preserve observed alarm states without assigning an unknown transition time.
ALTER TABLE device_sensor.events
    ADD COLUMN observation TEXT NOT NULL DEFAULT 'live'
    CHECK (observation IN ('live', 'reconnect'));

CREATE OR REPLACE FUNCTION device_sensor.fn_append_events_with_observation(
    p_device  INT[],
    p_source  VARCHAR(12)[],
    p_kind    VARCHAR(24)[],
    p_channel SMALLINT[],
    p_ts      BIGINT[],
    p_state   SMALLINT[],
    p_observation TEXT[]
)
RETURNS void
LANGUAGE sql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS
$$
    INSERT INTO device_sensor.events (ts, device, source, kind, channel, state, observation)
    SELECT
        to_timestamp(u._ts), u.device, u.source, u.kind, u.channel, u.state, u.observation
    FROM unnest(p_device, p_source, p_kind, p_channel, p_ts, p_state, p_observation)
         AS u(device, source, kind, channel, _ts, state, observation);
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_append_events(
    p_device  INT[],
    p_source  VARCHAR(12)[],
    p_kind    VARCHAR(24)[],
    p_channel SMALLINT[],
    p_ts      BIGINT[],
    p_state   SMALLINT[]
)
RETURNS void
LANGUAGE sql
AS $$
    SELECT device_sensor.fn_append_events_with_observation(p_device, p_source, p_kind, p_channel, p_ts, p_state,
        array_fill('live'::TEXT, ARRAY[cardinality(p_state)]));
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_append_capture_batches_with_observation(
    p_batch_ids          VARCHAR(100)[],
    p_numeric_batch_ids  VARCHAR(100)[],
    p_numeric_device     INT[],
    p_numeric_source     VARCHAR(12)[],
    p_numeric_kind       VARCHAR(24)[],
    p_numeric_channel    SMALLINT[],
    p_numeric_ts         BIGINT[],
    p_numeric_val        REAL[],
    p_event_batch_ids    VARCHAR(100)[],
    p_event_device       INT[],
    p_event_source       VARCHAR(12)[],
    p_event_kind         VARCHAR(24)[],
    p_event_channel      SMALLINT[],
    p_event_ts           BIGINT[],
    p_event_state        SMALLINT[],
    p_event_observation  TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
AS
$$
DECLARE
    v_new_batch_ids VARCHAR(100)[];
    v_numeric_device INT[];
    v_numeric_source VARCHAR(12)[];
    v_numeric_kind VARCHAR(24)[];
    v_numeric_channel SMALLINT[];
    v_numeric_ts BIGINT[];
    v_numeric_val REAL[];
    v_event_device INT[];
    v_event_source VARCHAR(12)[];
    v_event_kind VARCHAR(24)[];
    v_event_channel SMALLINT[];
    v_event_ts BIGINT[];
    v_event_state SMALLINT[];
    v_event_observation TEXT[];
    v_committed_rows INT := 0;
BEGIN
    IF cardinality(p_batch_ids) = 0 OR EXISTS (
        SELECT 1 FROM unnest(p_batch_ids) AS id WHERE id IS NULL OR id = ''
    ) THEN
        RAISE EXCEPTION 'sensor capture requires non-empty batch ids';
    END IF;

    IF cardinality(p_numeric_batch_ids) <> cardinality(p_numeric_device)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_source)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_kind)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_channel)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_ts)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_val)
       OR cardinality(p_event_batch_ids) <> cardinality(p_event_device)
       OR cardinality(p_event_device) <> cardinality(p_event_source)
       OR cardinality(p_event_device) <> cardinality(p_event_kind)
       OR cardinality(p_event_device) <> cardinality(p_event_channel)
       OR cardinality(p_event_device) <> cardinality(p_event_ts)
       OR cardinality(p_event_device) <> cardinality(p_event_state)
       OR cardinality(p_event_device) <> cardinality(p_event_observation) THEN
        RAISE EXCEPTION 'sensor capture row arrays must have equal lengths';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM unnest(p_numeric_batch_ids || p_event_batch_ids) AS row_batch_id
         WHERE NOT (row_batch_id = ANY(p_batch_ids))
    ) THEN
        RAISE EXCEPTION 'sensor capture row references an unknown batch id';
    END IF;

    WITH inserted AS (
        INSERT INTO device_sensor.capture_batch_receipt (batch_id)
        SELECT DISTINCT id FROM unnest(p_batch_ids) AS id
        ON CONFLICT (batch_id) DO NOTHING
        RETURNING batch_id
    )
    SELECT COALESCE(array_agg(batch_id), ARRAY[]::VARCHAR(100)[])
      INTO v_new_batch_ids
      FROM inserted;

    SELECT array_agg(device ORDER BY ord),
           array_agg(source ORDER BY ord),
           array_agg(kind ORDER BY ord),
           array_agg(channel ORDER BY ord),
           array_agg(ts ORDER BY ord),
           array_agg(val ORDER BY ord)
      INTO v_numeric_device,
           v_numeric_source,
           v_numeric_kind,
           v_numeric_channel,
           v_numeric_ts,
           v_numeric_val
      FROM unnest(
          p_numeric_batch_ids,
          p_numeric_device,
          p_numeric_source,
          p_numeric_kind,
          p_numeric_channel,
          p_numeric_ts,
          p_numeric_val
      ) WITH ORDINALITY AS row_data(
          batch_id, device, source, kind, channel, ts, val, ord
      )
     WHERE batch_id = ANY(v_new_batch_ids);

    IF cardinality(v_numeric_device) > 0 THEN
        PERFORM device_sensor.fn_append_numeric_15min(
            v_numeric_device,
            v_numeric_source,
            v_numeric_kind,
            v_numeric_channel,
            v_numeric_ts,
            v_numeric_val
        );
        v_committed_rows := v_committed_rows + cardinality(v_numeric_device);
    END IF;

    SELECT array_agg(device ORDER BY ord),
           array_agg(source ORDER BY ord),
           array_agg(kind ORDER BY ord),
           array_agg(channel ORDER BY ord),
           array_agg(ts ORDER BY ord),
           array_agg(state ORDER BY ord),
           array_agg(observation ORDER BY ord)
      INTO v_event_device,
           v_event_source,
           v_event_kind,
           v_event_channel,
           v_event_ts,
           v_event_state,
           v_event_observation
      FROM unnest(
          p_event_batch_ids,
          p_event_device,
          p_event_source,
          p_event_kind,
          p_event_channel,
          p_event_ts,
          p_event_state,
          p_event_observation
      ) WITH ORDINALITY AS row_data(
          batch_id, device, source, kind, channel, ts, state, observation, ord
      )
     WHERE batch_id = ANY(v_new_batch_ids);

    IF cardinality(v_event_device) > 0 THEN
        PERFORM device_sensor.fn_append_events_with_observation(
            v_event_device,
            v_event_source,
            v_event_kind,
            v_event_channel,
            v_event_ts,
            v_event_state,
            v_event_observation
        );
        v_committed_rows := v_committed_rows + cardinality(v_event_device);
    END IF;

    RETURN jsonb_build_object(
        'committedBatches', cardinality(v_new_batch_ids),
        'committedRows', v_committed_rows
    );
END;
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_append_capture_batches(
    p_batch_ids          VARCHAR(100)[],
    p_numeric_batch_ids  VARCHAR(100)[],
    p_numeric_device     INT[],
    p_numeric_source     VARCHAR(12)[],
    p_numeric_kind       VARCHAR(24)[],
    p_numeric_channel    SMALLINT[],
    p_numeric_ts         BIGINT[],
    p_numeric_val        REAL[],
    p_event_batch_ids    VARCHAR(100)[],
    p_event_device       INT[],
    p_event_source       VARCHAR(12)[],
    p_event_kind         VARCHAR(24)[],
    p_event_channel      SMALLINT[],
    p_event_ts           BIGINT[],
    p_event_state        SMALLINT[]
)
RETURNS JSONB
LANGUAGE sql
AS $$
    SELECT device_sensor.fn_append_capture_batches_with_observation(p_batch_ids,
        p_numeric_batch_ids,
        p_numeric_device,
        p_numeric_source,
        p_numeric_kind,
        p_numeric_channel,
        p_numeric_ts,
        p_numeric_val,
        p_event_batch_ids,
        p_event_device,
        p_event_source,
        p_event_kind,
        p_event_channel,
        p_event_ts,
        p_event_state,
        array_fill('live'::TEXT, ARRAY[cardinality(p_event_state)]));
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_events_query_with_observation(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_limit           INTEGER,
    p_offset          INTEGER DEFAULT 0
)
RETURNS TABLE (
    ts        TIMESTAMPTZ,
    device_id INTEGER,
    source    VARCHAR(12),
    kind      VARCHAR(24),
    channel   SMALLINT,
    state     SMALLINT,
    observation TEXT
)
LANGUAGE sql
STABLE
AS $$
    SELECT e.ts, e.device, e.source, e.kind, e.channel, e.state, e.observation
      FROM device_sensor.events e
      JOIN device.list dl ON dl.id = e.device
     WHERE e.device = ANY(p_device_ids)
       AND (p_organization_id IS NULL OR dl.organization_id = p_organization_id)
       AND (p_kind IS NULL OR e.kind = p_kind)
       AND e.ts >= p_from
       AND e.ts < p_to
     ORDER BY e.ts DESC, e.device DESC, e.source DESC, e.kind DESC, e.channel DESC NULLS LAST, e.state DESC, e.observation DESC
     LIMIT p_limit
    OFFSET GREATEST(p_offset, 0);
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_events_query(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_limit           INTEGER DEFAULT NULL
)
RETURNS TABLE (
    ts        TIMESTAMPTZ,
    device_id INTEGER,
    source    VARCHAR(12),
    kind      VARCHAR(24),
    channel   SMALLINT,
    state     SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT q.ts, q.device_id, q.source, q.kind, q.channel, q.state
      FROM device_sensor.fn_events_query_with_observation(
          p_organization_id, p_device_ids, p_kind, p_from, p_to, p_limit, 0) q;
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_events_query_paged(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_limit           INTEGER,
    p_offset          INTEGER DEFAULT 0
)
RETURNS TABLE (
    ts        TIMESTAMPTZ,
    device_id INTEGER,
    source    VARCHAR(12),
    kind      VARCHAR(24),
    channel   SMALLINT,
    state     SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT q.ts, q.device_id, q.source, q.kind, q.channel, q.state
      FROM device_sensor.fn_events_query_with_observation(
          p_organization_id, p_device_ids, p_kind, p_from, p_to, p_limit, p_offset) q;
$$;

--------------DOWN
SET search_path TO public;

CREATE OR REPLACE FUNCTION device_sensor.fn_append_events(
    p_device  INT[],
    p_source  VARCHAR(12)[],
    p_kind    VARCHAR(24)[],
    p_channel SMALLINT[],
    p_ts      BIGINT[],
    p_state   SMALLINT[]
)
RETURNS void
LANGUAGE sql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS
$$
    INSERT INTO device_sensor.events (ts, device, source, kind, channel, state)
    SELECT
        to_timestamp(u._ts), u.device, u.source, u.kind, u.channel, u.state
    FROM unnest(p_device, p_source, p_kind, p_channel, p_ts, p_state)
         AS u(device, source, kind, channel, _ts, state);
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_append_capture_batches(
    p_batch_ids          VARCHAR(100)[],
    p_numeric_batch_ids  VARCHAR(100)[],
    p_numeric_device     INT[],
    p_numeric_source     VARCHAR(12)[],
    p_numeric_kind       VARCHAR(24)[],
    p_numeric_channel    SMALLINT[],
    p_numeric_ts         BIGINT[],
    p_numeric_val        REAL[],
    p_event_batch_ids    VARCHAR(100)[],
    p_event_device       INT[],
    p_event_source       VARCHAR(12)[],
    p_event_kind         VARCHAR(24)[],
    p_event_channel      SMALLINT[],
    p_event_ts           BIGINT[],
    p_event_state        SMALLINT[]
)
RETURNS JSONB
LANGUAGE plpgsql
AS
$$
DECLARE
    v_new_batch_ids VARCHAR(100)[];
    v_numeric_device INT[];
    v_numeric_source VARCHAR(12)[];
    v_numeric_kind VARCHAR(24)[];
    v_numeric_channel SMALLINT[];
    v_numeric_ts BIGINT[];
    v_numeric_val REAL[];
    v_event_device INT[];
    v_event_source VARCHAR(12)[];
    v_event_kind VARCHAR(24)[];
    v_event_channel SMALLINT[];
    v_event_ts BIGINT[];
    v_event_state SMALLINT[];
    v_committed_rows INT := 0;
BEGIN
    IF cardinality(p_batch_ids) = 0 OR EXISTS (
        SELECT 1 FROM unnest(p_batch_ids) AS id WHERE id IS NULL OR id = ''
    ) THEN
        RAISE EXCEPTION 'sensor capture requires non-empty batch ids';
    END IF;

    IF cardinality(p_numeric_batch_ids) <> cardinality(p_numeric_device)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_source)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_kind)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_channel)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_ts)
       OR cardinality(p_numeric_device) <> cardinality(p_numeric_val)
       OR cardinality(p_event_batch_ids) <> cardinality(p_event_device)
       OR cardinality(p_event_device) <> cardinality(p_event_source)
       OR cardinality(p_event_device) <> cardinality(p_event_kind)
       OR cardinality(p_event_device) <> cardinality(p_event_channel)
       OR cardinality(p_event_device) <> cardinality(p_event_ts)
       OR cardinality(p_event_device) <> cardinality(p_event_state) THEN
        RAISE EXCEPTION 'sensor capture row arrays must have equal lengths';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM unnest(p_numeric_batch_ids || p_event_batch_ids) AS row_batch_id
         WHERE NOT (row_batch_id = ANY(p_batch_ids))
    ) THEN
        RAISE EXCEPTION 'sensor capture row references an unknown batch id';
    END IF;

    WITH inserted AS (
        INSERT INTO device_sensor.capture_batch_receipt (batch_id)
        SELECT DISTINCT id FROM unnest(p_batch_ids) AS id
        ON CONFLICT (batch_id) DO NOTHING
        RETURNING batch_id
    )
    SELECT COALESCE(array_agg(batch_id), ARRAY[]::VARCHAR(100)[])
      INTO v_new_batch_ids
      FROM inserted;

    SELECT array_agg(device ORDER BY ord),
           array_agg(source ORDER BY ord),
           array_agg(kind ORDER BY ord),
           array_agg(channel ORDER BY ord),
           array_agg(ts ORDER BY ord),
           array_agg(val ORDER BY ord)
      INTO v_numeric_device,
           v_numeric_source,
           v_numeric_kind,
           v_numeric_channel,
           v_numeric_ts,
           v_numeric_val
      FROM unnest(
          p_numeric_batch_ids,
          p_numeric_device,
          p_numeric_source,
          p_numeric_kind,
          p_numeric_channel,
          p_numeric_ts,
          p_numeric_val
      ) WITH ORDINALITY AS row_data(
          batch_id, device, source, kind, channel, ts, val, ord
      )
     WHERE batch_id = ANY(v_new_batch_ids);

    IF cardinality(v_numeric_device) > 0 THEN
        PERFORM device_sensor.fn_append_numeric_15min(
            v_numeric_device,
            v_numeric_source,
            v_numeric_kind,
            v_numeric_channel,
            v_numeric_ts,
            v_numeric_val
        );
        v_committed_rows := v_committed_rows + cardinality(v_numeric_device);
    END IF;

    SELECT array_agg(device ORDER BY ord),
           array_agg(source ORDER BY ord),
           array_agg(kind ORDER BY ord),
           array_agg(channel ORDER BY ord),
           array_agg(ts ORDER BY ord),
           array_agg(state ORDER BY ord)
      INTO v_event_device,
           v_event_source,
           v_event_kind,
           v_event_channel,
           v_event_ts,
           v_event_state
      FROM unnest(
          p_event_batch_ids,
          p_event_device,
          p_event_source,
          p_event_kind,
          p_event_channel,
          p_event_ts,
          p_event_state
      ) WITH ORDINALITY AS row_data(
          batch_id, device, source, kind, channel, ts, state, ord
      )
     WHERE batch_id = ANY(v_new_batch_ids);

    IF cardinality(v_event_device) > 0 THEN
        PERFORM device_sensor.fn_append_events(
            v_event_device,
            v_event_source,
            v_event_kind,
            v_event_channel,
            v_event_ts,
            v_event_state
        );
        v_committed_rows := v_committed_rows + cardinality(v_event_device);
    END IF;

    RETURN jsonb_build_object(
        'committedBatches', cardinality(v_new_batch_ids),
        'committedRows', v_committed_rows
    );
END;
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_events_query(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_limit           INTEGER DEFAULT NULL
)
RETURNS TABLE (
    ts        TIMESTAMPTZ,
    device_id INTEGER,
    source    VARCHAR(12),
    kind      VARCHAR(24),
    channel   SMALLINT,
    state     SMALLINT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    WITH allowed AS (
        SELECT id FROM device.list
         WHERE id = ANY(p_device_ids)
           AND (p_organization_id IS NULL OR organization_id = p_organization_id)
    )
    SELECT e.ts, e.device, e.source, e.kind, e.channel, e.state
    FROM device_sensor.events e
    JOIN allowed a ON a.id = e.device
    WHERE (p_kind IS NULL OR e.kind = p_kind)
      AND e.ts >= p_from
      AND e.ts <  p_to
    ORDER BY e.ts DESC
    LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_events_query_paged(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_limit           INTEGER,
    p_offset          INTEGER DEFAULT 0
)
RETURNS TABLE (
    ts        TIMESTAMPTZ,
    device_id INTEGER,
    source    VARCHAR(12),
    kind      VARCHAR(24),
    channel   SMALLINT,
    state     SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT e.ts, e.device, e.source, e.kind, e.channel, e.state
      FROM device_sensor.events e
      JOIN device.list dl ON dl.id = e.device
     WHERE e.device = ANY(p_device_ids)
       AND (p_organization_id IS NULL OR dl.organization_id = p_organization_id)
       AND (p_kind IS NULL OR e.kind = p_kind)
       AND e.ts >= p_from
       AND e.ts < p_to
     ORDER BY e.ts DESC, e.device DESC, e.source DESC, e.kind DESC, e.channel DESC NULLS LAST, e.state DESC
     LIMIT p_limit
    OFFSET GREATEST(p_offset, 0);
$$;
DROP FUNCTION device_sensor.fn_append_capture_batches_with_observation(
    VARCHAR[], VARCHAR[], INT[], VARCHAR[], VARCHAR[], SMALLINT[], BIGINT[], REAL[],
    VARCHAR[], INT[], VARCHAR[], VARCHAR[], SMALLINT[], BIGINT[], SMALLINT[], TEXT[]);
DROP FUNCTION device_sensor.fn_append_events_with_observation(
    INT[], VARCHAR[], VARCHAR[], SMALLINT[], BIGINT[], SMALLINT[], TEXT[]);
DROP FUNCTION device_sensor.fn_events_query_with_observation(
    VARCHAR, INTEGER[], VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER);
ALTER TABLE device_sensor.events DROP COLUMN observation;
