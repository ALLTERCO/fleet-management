--------------UP
DO $$
DECLARE
    last_id INT;
    last_ts TIMESTAMPTZ;
BEGIN
    LOOP
        WITH batch AS MATERIALIZED (
            SELECT id, ts
              FROM logging.audit_log
             WHERE username = '<deleted-user>' AND actor_user_id IS NULL
               AND (ip_address IS NOT NULL OR error_message IS NOT NULL
                    OR params IS DISTINCT FROM '{}'::JSONB)
               AND (last_id IS NULL OR (id, ts) > (last_id, last_ts))
             ORDER BY id, ts
             LIMIT 1000
        ), scrubbed AS (
            UPDATE logging.audit_log a
               SET ip_address = NULL, params = '{}'::JSONB, error_message = NULL
              FROM batch b
             WHERE a.id = b.id AND a.ts = b.ts
               AND a.username = '<deleted-user>' AND a.actor_user_id IS NULL
             RETURNING a.id
        )
        SELECT id, ts INTO last_id, last_ts
          FROM batch ORDER BY id DESC, ts DESC LIMIT 1;
        EXIT WHEN NOT FOUND;
        COMMIT;
    END LOOP;
END;
$$;

--------------DOWN
-- Erased personal data must not be reconstructed on rollback.
SELECT 1;
