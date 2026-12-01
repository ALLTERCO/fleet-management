--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: capture writes go through fn_append_capture_batches_organization_fenced.
DROP FUNCTION IF EXISTS device_sensor.fn_append_capture_batch(
    VARCHAR, BIGINT, BIGINT, INT[], VARCHAR[], VARCHAR[], SMALLINT[], BIGINT[],
    REAL[], INT[], VARCHAR[], VARCHAR[], SMALLINT[], BIGINT[], SMALLINT[]
);
--------------DOWN
SET search_path TO public;
-- from 6500_fn_append_capture_batch.sql
CREATE OR REPLACE FUNCTION device_sensor.fn_append_capture_batch(
    p_stream_key       VARCHAR(255),
    p_last_ms          BIGINT,
    p_last_seq         BIGINT,
    p_numeric_device   INT[],
    p_numeric_source   VARCHAR(12)[],
    p_numeric_kind     VARCHAR(24)[],
    p_numeric_channel  SMALLINT[],
    p_numeric_ts       BIGINT[],
    p_numeric_val      REAL[],
    p_event_device     INT[],
    p_event_source     VARCHAR(12)[],
    p_event_kind       VARCHAR(24)[],
    p_event_channel    SMALLINT[],
    p_event_ts         BIGINT[],
    p_event_state      SMALLINT[]
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS
$$
DECLARE
    v_last_ms BIGINT;
    v_last_seq BIGINT;
BEGIN
    IF p_last_ms < 0 OR p_last_seq < 0 THEN
        RAISE EXCEPTION 'sensor capture stream id must be non-negative';
    END IF;

    INSERT INTO device_sensor.capture_watermark (stream_key)
    VALUES (p_stream_key)
    ON CONFLICT (stream_key) DO NOTHING;

    SELECT last_ms, last_seq
      INTO v_last_ms, v_last_seq
      FROM device_sensor.capture_watermark
     WHERE stream_key = p_stream_key
       FOR UPDATE;

    IF (p_last_ms, p_last_seq) <= (v_last_ms, v_last_seq) THEN
        RETURN FALSE;
    END IF;

    IF cardinality(p_numeric_device) > 0 THEN
        PERFORM device_sensor.fn_append_numeric_15min(
            p_numeric_device,
            p_numeric_source,
            p_numeric_kind,
            p_numeric_channel,
            p_numeric_ts,
            p_numeric_val
        );
    END IF;

    IF cardinality(p_event_device) > 0 THEN
        PERFORM device_sensor.fn_append_events(
            p_event_device,
            p_event_source,
            p_event_kind,
            p_event_channel,
            p_event_ts,
            p_event_state
        );
    END IF;

    UPDATE device_sensor.capture_watermark
       SET last_ms = p_last_ms,
           last_seq = p_last_seq,
           updated_at = NOW()
     WHERE stream_key = p_stream_key;

    RETURN TRUE;
END;
$$;
