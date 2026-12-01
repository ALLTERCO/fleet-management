--------------UP
SET search_path TO device_em, public;

-- At the 4 MB server default the sweep's sorts spill about 6 MB per call to temporary files.
ALTER FUNCTION device_em.fn_em_close_sweep_v7(INTEGER, INTEGER, INTEGER)
    SET work_mem TO '64MB';

--------------DOWN
SET search_path TO device_em, public;

ALTER FUNCTION device_em.fn_em_close_sweep_v7(INTEGER, INTEGER, INTEGER)
    RESET work_mem;
