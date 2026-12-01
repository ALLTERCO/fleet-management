--------------UP
-- One receipt per status chunk, so the drainer and the direct fallback never both insert it.
CREATE TABLE device.status_batch_receipt (
    batch_id VARCHAR(100) PRIMARY KEY,
    writer VARCHAR(16) NOT NULL CHECK (writer IN ('direct', 'stream')),
    committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS status_batch_receipt_committed_at_idx
    ON device.status_batch_receipt (committed_at);

-- Returns only chunk ids inserted by this call, since projection is not idempotent.
CREATE FUNCTION device.fn_status_push_batches(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts BIGINT[],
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
        WHERE batch_id = ANY(v_new_batch_ids);

    RETURN v_new_batch_ids;
END;
$$;

-- 72 h outlives the 24 h stream window plus the 24 h stream TTL (STATUS_STREAM_WINDOW_MS in StatusStream.ts).
CREATE FUNCTION device.fn_status_batch_receipt_expire()
RETURNS INTEGER
LANGUAGE plpgsql
AS
$$
DECLARE
    v_count INTEGER;
BEGIN
    DELETE FROM device.status_batch_receipt
     WHERE committed_at < clock_timestamp() - INTERVAL '72 hours';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

CREATE PROCEDURE device.job_expire_status_batch_receipt(job_id INT, config JSONB)
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM device.fn_status_batch_receipt_expire();
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM timescaledb_information.jobs
         WHERE proc_schema = 'device' AND proc_name = 'job_expire_status_batch_receipt'
    ) THEN
        PERFORM add_job('device.job_expire_status_batch_receipt', INTERVAL '1 hour',
                        config => '{}'::jsonb);
    END IF;
END;
$$;
--------------DOWN
DO $$
DECLARE
    v_job INTEGER;
BEGIN
    FOR v_job IN
        SELECT job_id FROM timescaledb_information.jobs
         WHERE proc_schema = 'device' AND proc_name = 'job_expire_status_batch_receipt'
    LOOP
        PERFORM delete_job(v_job);
    END LOOP;
END;
$$;

DROP PROCEDURE IF EXISTS device.job_expire_status_batch_receipt(INT, JSONB);
DROP FUNCTION IF EXISTS device.fn_status_batch_receipt_expire();
DROP FUNCTION IF EXISTS device.fn_status_push_batches(
    VARCHAR(16),
    VARCHAR(100)[],
    VARCHAR(100)[],
    BIGINT[],
    INT[],
    VARCHAR(100)[],
    VARCHAR(80)[],
    NUMERIC(28, 8)[],
    NUMERIC(28, 8)[]
);
DROP TABLE IF EXISTS device.status_batch_receipt;
