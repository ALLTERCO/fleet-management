--------------UP
SET search_path TO public;

-- Device journal rows behind the connection fence. Each row carries the epoch
-- and lease of the connection that saw it (null: no connection, passes).
-- Connect and disconnect rows are device state (strict fence); the other
-- device events are facts (non-strict fence with the late grace).
CREATE OR REPLACE FUNCTION fm.fn_event_journal_append_device_batch_fenced(
    p_organization_id VARCHAR,
    p_device_ids VARCHAR[],
    p_event_types VARCHAR[],
    p_user_ids VARCHAR[],
    p_payloads JSONB[],
    p_epochs BIGINT[],
    p_leases UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
)
RETURNS TABLE (written INTEGER, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_ids TEXT[];
    v_epochs BIGINT[];
    v_leases UUID[];
    v_strict BOOLEAN[];
    v_fenced BOOLEAN[];
    v_keep BOOLEAN[];
BEGIN
    IF coalesce(cardinality(p_epochs), 0) <> coalesce(cardinality(p_device_ids), 0)
       OR coalesce(cardinality(p_leases), 0) <> coalesce(cardinality(p_device_ids), 0) THEN
        RAISE EXCEPTION 'event journal fence arrays must match the rows'
            USING ERRCODE = '22023';
    END IF;
    -- One fence call: an entry per (connection, kind) in the batch.
    SELECT coalesce(array_agg(f.id), '{}'), coalesce(array_agg(f.epoch), '{}'),
           coalesce(array_agg(f.lease), '{}'), coalesce(array_agg(f.is_strict), '{}')
      INTO v_ids, v_epochs, v_leases, v_strict
      FROM (
          SELECT DISTINCT r.id::TEXT AS id, r.epoch, r.lease,
                 r.event_type IN ('Shelly.Connect', 'Shelly.Disconnect') AS is_strict
            FROM unnest(p_device_ids, p_event_types, p_epochs, p_leases)
                 AS r(id, event_type, epoch, lease)
           WHERE r.lease IS NOT NULL
      ) f;
    v_fenced := device.fn_connection_fence_mask(
        v_ids, v_epochs, v_leases, v_strict, p_grace_ms
    );
    fenced_leases := ARRAY(
        SELECT DISTINCT u.lease
          FROM unnest(v_leases, v_fenced) AS u(lease, fenced)
         WHERE u.fenced
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_keep := ARRAY(
            SELECT NOT EXISTS (
                       SELECT 1
                         FROM unnest(v_leases, v_strict, v_fenced)
                              AS e(lease, is_strict, fenced)
                        WHERE e.fenced AND e.lease = r.lease
                          AND e.is_strict = (r.event_type IN ('Shelly.Connect', 'Shelly.Disconnect'))
                   )
              FROM unnest(p_event_types, p_leases) WITH ORDINALITY
                   AS r(event_type, lease, o)
             ORDER BY r.o
        );
        fenced_rows := cardinality(array_positions(v_keep, false));
        IF p_enforce THEN
            p_device_ids := device.fn_keep(p_device_ids, v_keep);
            p_user_ids := device.fn_keep(p_user_ids, v_keep);
            p_payloads := device.fn_keep(p_payloads, v_keep);
            p_event_types := device.fn_keep(p_event_types, v_keep);
        END IF;
    END IF;
    written := CASE
        WHEN coalesce(cardinality(p_device_ids), 0) = 0 THEN 0
        ELSE fm.fn_event_journal_append_device_batch(
            p_organization_id, p_device_ids, p_event_types, p_user_ids,
            p_payloads
        )
    END;
    RETURN NEXT;
END;
$$;

--------------DOWN
SET search_path TO public;

-- Callers revert to the unfenced batch first; no journal rows change.
DROP FUNCTION IF EXISTS fm.fn_event_journal_append_device_batch_fenced(
    VARCHAR, VARCHAR[], VARCHAR[], VARCHAR[], JSONB[], BIGINT[], UUID[],
    BOOLEAN, INTEGER
);
