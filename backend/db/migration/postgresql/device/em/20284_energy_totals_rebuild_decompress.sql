--------------UP
SET search_path TO device_em, public;

-- A backfill rebuild deletes hourly rows in compressed chunks; the default decompress cap would roll the batch back forever.
ALTER FUNCTION device_em.fn_energy_total_rebuild(INTEGER[], DATE[], BIGINT[], BIGINT, TIMESTAMPTZ)
    SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0';

--------------DOWN
SET search_path TO device_em, public;

ALTER FUNCTION device_em.fn_energy_total_rebuild(INTEGER[], DATE[], BIGINT[], BIGINT, TIMESTAMPTZ)
    RESET timescaledb.max_tuples_decompressed_per_dml_transaction;
