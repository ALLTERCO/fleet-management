--------------UP
-- Rewriting a live price with the same value changes nothing, so it fires no trigger and logs no stored cost rebuild.
SET search_path TO organization, public;

CREATE OR REPLACE FUNCTION organization.fn_tariff_live_append(
    p_tariff_id INT,
    p_ts        BIGINT,
    p_price     DOUBLE PRECISION
) RETURNS void
LANGUAGE sql
AS $$
    INSERT INTO organization.tariff_live_price AS t (tariff_id, ts, price)
    VALUES (p_tariff_id, to_timestamp(p_ts), p_price)
    ON CONFLICT (tariff_id, ts) DO UPDATE SET price = EXCLUDED.price
     WHERE t.price IS DISTINCT FROM EXCLUDED.price;
$$;
--------------DOWN
SET search_path TO organization, public;

CREATE OR REPLACE FUNCTION organization.fn_tariff_live_append(
    p_tariff_id INT,
    p_ts        BIGINT,
    p_price     DOUBLE PRECISION
) RETURNS void
LANGUAGE sql
AS $$
    INSERT INTO organization.tariff_live_price (tariff_id, ts, price)
    VALUES (p_tariff_id, to_timestamp(p_ts), p_price)
    ON CONFLICT (tariff_id, ts) DO UPDATE SET price = EXCLUDED.price;
$$;
