--------------UP
-- Energy meter readings live in device_em: em/em1 as the meter's 1-minute
-- records, channel counters in em_counter_reading. Their rows still claim the
-- batch receipt so projection sees them, but device.status no longer stores
-- them. Per-phase emdata counters have no other home and stay. Same pattern as
-- statusFieldQuery (shelly.dataTypes.ts).
CREATE OR REPLACE FUNCTION device.fn_status_push_batches(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[]
)
RETURNS VARCHAR(100)[]
LANGUAGE plpgsql
AS
$$
DECLARE
    v_new_batch_ids VARCHAR(100)[];
BEGIN
    IF cardinality(p_batch_ids) = 0 OR EXISTS (
        SELECT 1 FROM unnest(p_batch_ids) AS id WHERE id IS NULL OR id = ''
    ) THEN
        RAISE EXCEPTION 'status push requires non-empty batch ids';
    END IF;

    IF cardinality(p_row_batch_ids) <> cardinality(p_ts)
       OR cardinality(p_ts) <> cardinality(p_id)
       OR cardinality(p_ts) <> cardinality(p_field)
       OR cardinality(p_ts) <> cardinality(p_field_group)
       OR cardinality(p_ts) <> cardinality(p_value)
       OR cardinality(p_ts) <> cardinality(p_prev_value) THEN
        RAISE EXCEPTION 'status push row arrays must have equal lengths';
    END IF;

    IF EXISTS (
        SELECT 1 FROM unnest(p_row_batch_ids) AS row_batch_id
         WHERE row_batch_id IS NULL OR NOT (row_batch_id = ANY(p_batch_ids))
    ) THEN
        RAISE EXCEPTION 'status push row references an unknown batch id';
    END IF;

    -- Sorted inserts keep receipt lock order stable between writers.
    WITH inserted AS (
        INSERT INTO device.status_batch_receipt (batch_id, writer)
        SELECT id, p_writer
          FROM (SELECT DISTINCT id FROM unnest(p_batch_ids) AS id) AS ids
         ORDER BY id
        ON CONFLICT (batch_id) DO NOTHING
        RETURNING batch_id
    )
    SELECT COALESCE(array_agg(batch_id), ARRAY[]::VARCHAR(100)[])
      INTO v_new_batch_ids
      FROM inserted;

    INSERT INTO device.status (id, ts, field, field_group, "value", prev_value)
        SELECT
            id, to_timestamp(_ts) ts, field, field_group, value, prev_value
        FROM
            unnest(p_row_batch_ids, p_id, p_ts, p_field, p_field_group, p_value, p_prev_value)
                AS u(batch_id, id, _ts, field, field_group, value, prev_value)
        WHERE batch_id = ANY(v_new_batch_ids)
          AND field !~ '^(temperature|humidity|illuminance|bthomesensor):[0-9]+\.'
          AND field !~ '^((em1?|em1data):[0-9]+\.|emdata:[0-9]+\.(id|total_act|total_act_ret)$)';

    RETURN v_new_batch_ids;
END;
$$;
--------------DOWN
CREATE OR REPLACE FUNCTION device.fn_status_push_batches(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[]
)
RETURNS VARCHAR(100)[]
LANGUAGE plpgsql
AS
$$
DECLARE
    v_new_batch_ids VARCHAR(100)[];
BEGIN
    IF cardinality(p_batch_ids) = 0 OR EXISTS (
        SELECT 1 FROM unnest(p_batch_ids) AS id WHERE id IS NULL OR id = ''
    ) THEN
        RAISE EXCEPTION 'status push requires non-empty batch ids';
    END IF;

    IF cardinality(p_row_batch_ids) <> cardinality(p_ts)
       OR cardinality(p_ts) <> cardinality(p_id)
       OR cardinality(p_ts) <> cardinality(p_field)
       OR cardinality(p_ts) <> cardinality(p_field_group)
       OR cardinality(p_ts) <> cardinality(p_value)
       OR cardinality(p_ts) <> cardinality(p_prev_value) THEN
        RAISE EXCEPTION 'status push row arrays must have equal lengths';
    END IF;

    IF EXISTS (
        SELECT 1 FROM unnest(p_row_batch_ids) AS row_batch_id
         WHERE row_batch_id IS NULL OR NOT (row_batch_id = ANY(p_batch_ids))
    ) THEN
        RAISE EXCEPTION 'status push row references an unknown batch id';
    END IF;

    -- Sorted inserts keep receipt lock order stable between writers.
    WITH inserted AS (
        INSERT INTO device.status_batch_receipt (batch_id, writer)
        SELECT id, p_writer
          FROM (SELECT DISTINCT id FROM unnest(p_batch_ids) AS id) AS ids
         ORDER BY id
        ON CONFLICT (batch_id) DO NOTHING
        RETURNING batch_id
    )
    SELECT COALESCE(array_agg(batch_id), ARRAY[]::VARCHAR(100)[])
      INTO v_new_batch_ids
      FROM inserted;

    INSERT INTO device.status (id, ts, field, field_group, "value", prev_value)
        SELECT
            id, to_timestamp(_ts) ts, field, field_group, value, prev_value
        FROM
            unnest(p_row_batch_ids, p_id, p_ts, p_field, p_field_group, p_value, p_prev_value)
                AS u(batch_id, id, _ts, field, field_group, value, prev_value)
        WHERE batch_id = ANY(v_new_batch_ids)
          AND field !~ '^(temperature|humidity|illuminance|bthomesensor):[0-9]+\.';

    RETURN v_new_batch_ids;
END;
$$;
