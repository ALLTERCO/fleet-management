--------------UP
CREATE OR REPLACE FUNCTION logging.fn_audit_log_fence_erased_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.actor_user_id IS NULL AND NEW.username IS NULL THEN
            RETURN NEW;
        END IF;
        PERFORM pg_advisory_xact_lock_shared(
            hashtext('logging.audit_actor_erasure'), 0
        );
        IF EXISTS (
            SELECT 1
              FROM logging.erased_audit_actor f
             WHERE NEW.actor_user_id IS NOT NULL
               AND f.actor_user_id_sha256 =
                   sha256(convert_to(NEW.actor_user_id, 'UTF8'))
        ) OR (
            NEW.actor_user_id IS NULL
            AND EXISTS (
                SELECT 1
                  FROM logging.erased_audit_actor f
                 WHERE f.username_sha256 = sha256(convert_to(NEW.username, 'UTF8'))
                   AND NEW.ts <= f.erased_at
            )
        ) THEN
            NEW.username := '<deleted-user>';
            NEW.actor_user_id := NULL;
        END IF;
    END IF;
    -- Updates already hold row locks, so they must not acquire the erasure fence.
    IF NEW.username = '<deleted-user>' AND NEW.actor_user_id IS NULL THEN
        NEW.ip_address := NULL;
        NEW.params := '{}'::JSONB;
        NEW.error_message := NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER audit_log_fence_erased_actor
BEFORE INSERT OR UPDATE OF username, actor_user_id, ip_address, params, error_message
ON logging.audit_log
FOR EACH ROW EXECUTE FUNCTION logging.fn_audit_log_fence_erased_actor();

--------------DOWN
CREATE OR REPLACE FUNCTION logging.fn_audit_log_fence_erased_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.actor_user_id IS NULL AND NEW.username IS NULL THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock_shared(
        hashtext('logging.audit_actor_erasure'), 0
    );
    IF EXISTS (
        SELECT 1
          FROM logging.erased_audit_actor f
         WHERE NEW.actor_user_id IS NOT NULL
           AND f.actor_user_id_sha256 =
               sha256(convert_to(NEW.actor_user_id, 'UTF8'))
    ) OR (
        NEW.actor_user_id IS NULL
        AND EXISTS (
            SELECT 1
              FROM logging.erased_audit_actor f
             WHERE f.username_sha256 = sha256(convert_to(NEW.username, 'UTF8'))
               AND NEW.ts <= f.erased_at
        )
    ) THEN
        NEW.username := '<deleted-user>';
        NEW.actor_user_id := NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER audit_log_fence_erased_actor
BEFORE INSERT ON logging.audit_log
FOR EACH ROW EXECUTE FUNCTION logging.fn_audit_log_fence_erased_actor();
