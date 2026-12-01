--------------UP
CREATE OR REPLACE FUNCTION organization.fn_tariff_live_push(
    p_tariff_id integer,
    p_token_hash varchar,
    p_ts bigint,
    p_price double precision
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE tenant text;
BEGIN
    SELECT organization_id INTO tenant FROM organization.tariff WHERE id = p_tariff_id;
    IF tenant IS NULL THEN RETURN false; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:' || tenant, 0));
    IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id = tenant) THEN
        RETURN false;
    END IF;
    -- Hold the source until commit so a rotated token cannot authorize a later write.
    PERFORM 1 FROM organization.tariff_live_source
      WHERE tariff_id = p_tariff_id AND mode = 'push' AND push_token_hash = p_token_hash
      FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p_price IS NULL OR p_price IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invalid live price';
    END IF;
    PERFORM organization.fn_tariff_live_append(p_tariff_id, p_ts, p_price);
    PERFORM logging.fn_audit_log_add_batch(jsonb_build_array(jsonb_build_object(
        'event_type', 'rpc',
        'method', 'Tariff.PushLivePrice',
        'organization_id', tenant,
        'success', true,
        'params', jsonb_build_object('tariffId', p_tariff_id, 'price', p_price, 'authentication', 'push_token')
    )));
    RETURN true;
END;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_tariff_live_push(integer, varchar, bigint, double precision);
