--------------UP
SET search_path TO device_em, public;

-- Statement timeout for one report job read; local to the caller's transaction, never the session.
CREATE OR REPLACE FUNCTION device_em.fn_set_report_statement_timeout(p_ms INT)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
AS $$
BEGIN
    IF p_ms IS NULL OR p_ms < 0 THEN
        RAISE EXCEPTION 'REPORT_STATEMENT_TIMEOUT_INVALID' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('statement_timeout', p_ms || 'ms', TRUE);
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_set_report_statement_timeout(INT);
