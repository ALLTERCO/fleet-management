--------------UP
-- A device's newest connection owns it. The epoch grows on every takeover and
-- fences writes from older connections. Keyed by the device identity (the
-- external id), because a claim runs before a new device has a device.list row.
CREATE TABLE IF NOT EXISTS device.connection_epoch (
    shelly_id TEXT PRIMARY KEY,
    epoch BIGINT NOT NULL,
    lease_id UUID NOT NULL,
    owner_id TEXT,
    proven BOOLEAN NOT NULL DEFAULT false,
    claimed_at TIMESTAMPTZ NOT NULL,
    identity_hold_until TIMESTAMPTZ,
    identity_hold_token UUID
) WITH (fillfactor = 80);

-- A claim per device in one call. It takes the device stripes exclusively
-- first, so it waits for strict writes in flight and every later strict write
-- reads the new epoch. Rows are then locked in shelly_id order. takeover always
-- wins; if_free wins only a released, own or stale device. An identity hold
-- refuses.
-- shortcut: 256 stripes, unrelated devices share one; raise it if claims wait.
CREATE OR REPLACE FUNCTION device.fn_connection_claim(
    p_ids TEXT[],
    p_owner TEXT,
    p_leases UUID[],
    p_proven BOOLEAN[],
    p_modes TEXT[],
    p_stale_ms INTEGER
)
RETURNS TABLE (
    shelly_id TEXT,
    claimed BOOLEAN,
    epoch BIGINT,
    previous_owner TEXT,
    reason TEXT
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_stripe INTEGER;
BEGIN
    IF p_owner IS NULL OR p_owner = ''
       OR cardinality(p_ids) IS DISTINCT FROM cardinality(p_leases)
       OR cardinality(p_ids) IS DISTINCT FROM cardinality(p_proven)
       OR cardinality(p_ids) IS DISTINCT FROM cardinality(p_modes)
       OR p_stale_ms IS NULL OR p_stale_ms < 0 THEN
        RAISE EXCEPTION 'connection claim needs an owner and equal arrays'
            USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1
          FROM unnest(p_ids, p_leases, p_modes) AS r(id, lease, mode)
         WHERE r.id IS NULL OR r.lease IS NULL
            OR r.mode IS NULL OR r.mode NOT IN ('takeover', 'if_free')
    ) OR (SELECT count(DISTINCT r.id) FROM unnest(p_ids) AS r(id))
         <> cardinality(p_ids) THEN
        RAISE EXCEPTION 'connection claim needs one valid entry per device'
            USING ERRCODE = '22023';
    END IF;

    FOR v_stripe IN
        SELECT DISTINCT hashtext(r.id) & 255 FROM unnest(p_ids) AS r(id) ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock(hashtext('device.connection_epoch'), v_stripe);
    END LOOP;

    INSERT INTO device.connection_epoch AS c (shelly_id, epoch, lease_id, claimed_at)
    SELECT r.id, 0, r.lease, '-infinity'
      FROM unnest(p_ids, p_leases) AS r(id, lease)
     ORDER BY r.id
    ON CONFLICT (shelly_id) DO NOTHING;

    RETURN QUERY
    WITH req AS (
        SELECT r.id, r.lease, r.proven, r.mode
          FROM unnest(p_ids, p_leases, p_proven, p_modes)
               AS r(id, lease, proven, mode)
    ),
    cur AS MATERIALIZED (
        SELECT c.shelly_id, c.epoch, c.owner_id, c.claimed_at,
               c.identity_hold_until
          FROM device.connection_epoch c
         WHERE c.shelly_id = ANY(p_ids)
         ORDER BY c.shelly_id
           FOR NO KEY UPDATE
    ),
    judged AS MATERIALIZED (
        SELECT req.id, req.lease, req.proven,
               cur.epoch AS cur_epoch,
               cur.owner_id AS prev_owner,
               CASE
                   WHEN cur.identity_hold_until > now() THEN 'identity_hold'
                   WHEN req.mode = 'takeover'
                        OR cur.owner_id IS NULL
                        OR cur.owner_id = p_owner THEN NULL
                   WHEN GREATEST(
                            cur.claimed_at,
                            (SELECT d.last_seen
                               FROM device.list d
                              WHERE d.external_id = req.id)
                        ) < now() - p_stale_ms * INTERVAL '1 millisecond'
                        THEN NULL
                   ELSE 'busy'
               END AS reason
          FROM req
          JOIN cur ON cur.shelly_id = req.id
    ),
    won AS (
        UPDATE device.connection_epoch c
           SET epoch = c.epoch + 1,
               lease_id = j.lease,
               owner_id = p_owner,
               proven = j.proven,
               claimed_at = now()
          FROM judged j
         WHERE c.shelly_id = j.id
           AND j.reason IS NULL
        RETURNING c.shelly_id, c.epoch
    )
    SELECT j.id, j.reason IS NULL, COALESCE(w.epoch, j.cur_epoch),
           j.prev_owner, j.reason
      FROM judged j
      LEFT JOIN won w ON w.shelly_id = j.id
     ORDER BY j.id;
END;
$$;

-- Frees the device for an if_free claim. The epoch and lease stay valid, so
-- the connection's own late writes (its disconnect) still pass the fence.
CREATE OR REPLACE FUNCTION device.fn_connection_release(
    p_ids TEXT[],
    p_leases UUID[]
)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH req AS (
        SELECT r.id, r.lease FROM unnest(p_ids, p_leases) AS r(id, lease)
    ),
    locked AS (
        SELECT c.shelly_id
          FROM device.connection_epoch c
          JOIN req ON req.id = c.shelly_id AND req.lease = c.lease_id
         WHERE c.owner_id IS NOT NULL
         ORDER BY c.shelly_id
           FOR NO KEY UPDATE OF c
    ),
    released AS (
        UPDATE device.connection_epoch c
           SET owner_id = NULL
          FROM locked l
         WHERE c.shelly_id = l.shelly_id
        RETURNING 1
    )
    SELECT count(*)::INTEGER FROM released;
$$;

-- Gives the device back to the connection a never-registered newcomer of the
-- same process displaced: the newcomer's epoch passes to the incumbent's lease,
-- only while the newcomer's lease still holds the row. The epoch never goes
-- down, the newcomer wrote nothing under it, and the incumbent's late facts of
-- its old epoch keep the grace. Returns the epoch, or NULL when another claim
-- or an identity hold came first.
CREATE OR REPLACE FUNCTION device.fn_connection_restore(
    p_id TEXT,
    p_from_lease UUID,
    p_to_lease UUID,
    p_owner TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_epoch BIGINT;
BEGIN
    IF p_id IS NULL OR p_from_lease IS NULL OR p_to_lease IS NULL
       OR p_owner IS NULL OR p_owner = '' THEN
        RAISE EXCEPTION 'connection restore needs an id, two leases and an owner'
            USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(
        hashtext('device.connection_epoch'), hashtext(p_id) & 255
    );
    UPDATE device.connection_epoch c
       SET lease_id = p_to_lease,
           owner_id = p_owner
     WHERE c.shelly_id = p_id
       AND c.lease_id = p_from_lease
       AND NOT COALESCE(c.identity_hold_until > now(), false)
    RETURNING c.epoch INTO v_epoch;
    RETURN v_epoch;
END;
$$;

-- Holds both ids of a hardware replacement; a claim on a held id is refused.
CREATE OR REPLACE FUNCTION device.fn_connection_identity_hold(
    p_ids TEXT[],
    p_token UUID,
    p_ttl_ms INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
BEGIN
    IF p_token IS NULL OR p_ttl_ms IS NULL OR p_ttl_ms <= 0
       OR cardinality(p_ids) IS NULL OR array_position(p_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'identity hold needs ids, a token and a ttl'
            USING ERRCODE = '22023';
    END IF;
    INSERT INTO device.connection_epoch AS c (shelly_id, epoch, lease_id, claimed_at)
    SELECT DISTINCT r.id, 0::BIGINT, p_token, '-infinity'::TIMESTAMPTZ
      FROM unnest(p_ids) AS r(id)
     ORDER BY r.id
    ON CONFLICT (shelly_id) DO NOTHING;
    PERFORM 1
       FROM device.connection_epoch c
      WHERE c.shelly_id = ANY(p_ids)
      ORDER BY c.shelly_id
        FOR NO KEY UPDATE;
    IF EXISTS (
        SELECT 1
          FROM device.connection_epoch c
         WHERE c.shelly_id = ANY(p_ids)
           AND c.identity_hold_until > now()
           AND c.identity_hold_token IS DISTINCT FROM p_token
    ) THEN
        RETURN false;
    END IF;
    UPDATE device.connection_epoch c
       SET identity_hold_until = now() + p_ttl_ms * INTERVAL '1 millisecond',
           identity_hold_token = p_token
     WHERE c.shelly_id = ANY(p_ids);
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION device.fn_connection_identity_release(
    p_ids TEXT[],
    p_token UUID
)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH locked AS (
        SELECT c.shelly_id
          FROM device.connection_epoch c
         WHERE c.shelly_id = ANY(p_ids)
           AND c.identity_hold_token = p_token
         ORDER BY c.shelly_id
           FOR NO KEY UPDATE
    ),
    released AS (
        UPDATE device.connection_epoch c
           SET identity_hold_until = NULL,
               identity_hold_token = NULL
          FROM locked l
         WHERE c.shelly_id = l.shelly_id
        RETURNING 1
    )
    SELECT count(*)::INTEGER FROM released;
$$;

-- The fence: one entry per distinct connection in a write batch, and true
-- where its writes are fenced. A strict entry (device state) needs the current
-- epoch and lease, read after its stripe is locked shared, so a claim and the
-- write are ordered. A non-strict entry (device facts) also passes for the
-- epoch the current claim replaced, while that takeover is younger than the
-- grace on the database clock. Stripes cap the locks at 256 per transaction.
-- shortcut: a claim stalls strict writes of its stripe-mates; raise 256 if they wait.
CREATE OR REPLACE FUNCTION device.fn_connection_fence_mask(
    p_ids TEXT[],
    p_epochs BIGINT[],
    p_leases UUID[],
    p_strict BOOLEAN[],
    p_grace_ms INTEGER
)
RETURNS BOOLEAN[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_stripe INTEGER;
BEGIN
    IF cardinality(p_ids) IS DISTINCT FROM cardinality(p_epochs)
       OR cardinality(p_ids) IS DISTINCT FROM cardinality(p_leases)
       OR cardinality(p_ids) IS DISTINCT FROM cardinality(p_strict)
       OR p_grace_ms IS NULL OR p_grace_ms < 0 THEN
        RAISE EXCEPTION 'connection fence needs equal arrays and a grace'
            USING ERRCODE = '22023';
    END IF;
    IF coalesce(cardinality(p_ids), 0) = 0 THEN
        RETURN '{}'::BOOLEAN[];
    END IF;
    -- A later snapshot must see a claim that committed while this waited.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'connection fence needs read committed'
            USING ERRCODE = '0A000';
    END IF;
    FOR v_stripe IN
        SELECT DISTINCT hashtext(e.id) & 255
          FROM unnest(p_ids, p_strict, p_leases) AS e(id, is_strict, lease)
         WHERE e.is_strict AND e.lease IS NOT NULL
         ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock_shared(
            hashtext('device.connection_epoch'), v_stripe
        );
    END LOOP;
    RETURN ARRAY(
        SELECT NOT COALESCE(
                   c.epoch = e.epoch AND c.lease_id = e.lease
                   OR (NOT e.is_strict
                       AND e.epoch = c.epoch - 1
                       AND now() <= c.claimed_at + p_grace_ms * INTERVAL '1 millisecond'),
                   false
               )
          FROM unnest(p_ids, p_epochs, p_leases, p_strict)
               WITH ORDINALITY AS e(id, epoch, lease, is_strict, o)
          LEFT JOIN device.connection_epoch c ON c.shelly_id = e.id
         ORDER BY e.o
    );
END;
$$;

-- The fenced leases of one batch, all entries strict or all non-strict.
CREATE OR REPLACE FUNCTION device.fn_connection_fence(
    p_ids TEXT[],
    p_epochs BIGINT[],
    p_leases UUID[],
    p_strict BOOLEAN,
    p_grace_ms INTEGER
)
RETURNS UUID[]
LANGUAGE sql
AS $$
    SELECT ARRAY(
        SELECT DISTINCT u.lease
          FROM unnest(
                   p_leases,
                   device.fn_connection_fence_mask(
                       p_ids, p_epochs, p_leases,
                       array_fill(p_strict, ARRAY[coalesce(cardinality(p_ids), 0)]),
                       p_grace_ms
                   )
               ) AS u(lease, fenced)
         WHERE u.fenced AND u.lease IS NOT NULL
    );
$$;

-- Which rows to keep: rows of a device whose fence entry was fenced go.
CREATE OR REPLACE FUNCTION device.fn_fence_keep(
    p_row_device INT[],
    p_fence_device INT[],
    p_fence_lease UUID[],
    p_fenced UUID[]
)
RETURNS BOOLEAN[]
LANGUAGE sql
AS $$
    WITH bad AS (
        SELECT array_agg(f.device) AS devices
          FROM unnest(p_fence_device, p_fence_lease) AS f(device, lease)
         WHERE f.lease = ANY(p_fenced)
    )
    SELECT ARRAY(
        SELECT NOT COALESCE(r.device = ANY(bad.devices), false)
          FROM unnest(p_row_device) WITH ORDINALITY AS r(device, o), bad
         ORDER BY r.o
    );
$$;

-- The kept values of one row array, in order; NULL stays NULL.
CREATE OR REPLACE FUNCTION device.fn_keep(p_values ANYARRAY, p_keep BOOLEAN[])
RETURNS ANYARRAY
LANGUAGE sql
AS $$
    SELECT CASE
        WHEN p_values IS NULL THEN NULL
        ELSE ARRAY(
            SELECT u.v
              FROM unnest(p_values) WITH ORDINALITY AS u(v, o)
             WHERE p_keep[u.o]
             ORDER BY u.o
        )
    END;
$$;

-- JSON rows whose lease_id was fenced go; rows without a lease stay.
CREATE OR REPLACE FUNCTION device.fn_fence_drop_entries(
    p_entries JSONB,
    p_fenced UUID[]
)
RETURNS JSONB
LANGUAGE sql
AS $$
    SELECT coalesce(jsonb_agg(x.e ORDER BY x.o), '[]'::JSONB)
      FROM jsonb_array_elements(p_entries) WITH ORDINALITY AS x(e, o)
     WHERE NOT COALESCE((x.e->>'lease_id')::UUID = ANY(p_fenced), false);
$$;

-- Snapshot save behind the strict fence. The fence arrays name one entry per
-- connection; entries carry lease_id so a fenced one can be left out.
CREATE OR REPLACE FUNCTION device.fn_add_batch_fenced(
    p_entries JSONB,
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_kept JSONB;
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, true, 0
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_kept := device.fn_fence_drop_entries(p_entries, fenced_leases);
        fenced_rows := jsonb_array_length(p_entries) - jsonb_array_length(v_kept);
        IF p_enforce THEN p_entries := v_kept; END IF;
    END IF;
    stored := CASE
        WHEN jsonb_array_length(p_entries) = 0 THEN 0
        ELSE device.fn_add_batch(p_entries)
    END;
    RETURN NEXT;
END;
$$;

-- Status rows behind the non-strict fence. The fence arrays name one entry per
-- connection: its device.list id, external id, epoch and lease.
CREATE OR REPLACE FUNCTION device.fn_status_push_batches_fenced(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
)
RETURNS TABLE (
    batch_ids VARCHAR(100)[],
    fenced_rows INTEGER,
    fenced_leases UUID[]
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_keep BOOLEAN[];
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, false, p_grace_ms
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_keep := device.fn_fence_keep(
            p_id, p_fence_device, p_fence_lease, fenced_leases
        );
        fenced_rows := cardinality(array_positions(v_keep, false));
        IF p_enforce THEN
            p_row_batch_ids := device.fn_keep(p_row_batch_ids, v_keep);
            p_ts := device.fn_keep(p_ts, v_keep);
            p_id := device.fn_keep(p_id, v_keep);
            p_field := device.fn_keep(p_field, v_keep);
            p_field_group := device.fn_keep(p_field_group, v_keep);
            p_value := device.fn_keep(p_value, v_keep);
            p_prev_value := device.fn_keep(p_prev_value, v_keep);
        END IF;
    END IF;
    batch_ids := device.fn_status_push_batches(
        p_writer, p_batch_ids, p_row_batch_ids, p_ts, p_id, p_field,
        p_field_group, p_value, p_prev_value
    );
    RETURN NEXT;
END;
$$;

-- Device events behind the non-strict fence; rows carry their lease_id.
CREATE OR REPLACE FUNCTION device.fn_event_log_add_batch_fenced(
    p_entries JSONB,
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
)
RETURNS TABLE (
    accepted BIGINT,
    skipped BIGINT,
    fenced_rows INTEGER,
    fenced_leases UUID[]
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_kept JSONB;
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, false, p_grace_ms
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_kept := device.fn_fence_drop_entries(p_entries, fenced_leases);
        fenced_rows := jsonb_array_length(p_entries) - jsonb_array_length(v_kept);
        IF p_enforce THEN p_entries := v_kept; END IF;
    END IF;
    SELECT r.accepted, r.skipped
      INTO accepted, skipped
      FROM device.fn_event_log_add_batch(p_entries) AS r;
    RETURN NEXT;
END;
$$;

--------------DOWN
-- Callers revert to the unfenced functions first; epochs rebuild on the next
-- connects, so dropping the table loses no device data.
DROP FUNCTION IF EXISTS device.fn_event_log_add_batch_fenced(
    JSONB, TEXT[], BIGINT[], UUID[], BOOLEAN, INTEGER
);
DROP FUNCTION IF EXISTS device.fn_status_push_batches_fenced(
    VARCHAR(16), VARCHAR(100)[], VARCHAR(100)[], DOUBLE PRECISION[], INT[],
    VARCHAR(100)[], VARCHAR(80)[], NUMERIC(28, 8)[], NUMERIC(28, 8)[],
    INT[], TEXT[], BIGINT[], UUID[], BOOLEAN, INTEGER
);
DROP FUNCTION IF EXISTS device.fn_add_batch_fenced(JSONB, TEXT[], BIGINT[], UUID[], BOOLEAN);
DROP FUNCTION IF EXISTS device.fn_fence_drop_entries(JSONB, UUID[]);
DROP FUNCTION IF EXISTS device.fn_keep(ANYARRAY, BOOLEAN[]);
DROP FUNCTION IF EXISTS device.fn_fence_keep(INT[], INT[], UUID[], UUID[]);
DROP FUNCTION IF EXISTS device.fn_connection_fence(TEXT[], BIGINT[], UUID[], BOOLEAN, INTEGER);
DROP FUNCTION IF EXISTS device.fn_connection_fence_mask(TEXT[], BIGINT[], UUID[], BOOLEAN[], INTEGER);
DROP FUNCTION IF EXISTS device.fn_connection_identity_release(TEXT[], UUID);
DROP FUNCTION IF EXISTS device.fn_connection_identity_hold(TEXT[], UUID, INTEGER);
DROP FUNCTION IF EXISTS device.fn_connection_restore(TEXT, UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS device.fn_connection_release(TEXT[], UUID[]);
DROP FUNCTION IF EXISTS device.fn_connection_claim(TEXT[], TEXT, UUID[], BOOLEAN[], TEXT[], INTEGER);
DROP TABLE IF EXISTS device.connection_epoch;
