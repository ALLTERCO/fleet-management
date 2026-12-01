--------------UP
-- Sync positions reuse one plan: a custom plan prunes stats chunks at planning, so it always looked cheaper and was rebuilt (~10 ms) on every call.
SET search_path TO device_em, public;

ALTER FUNCTION device_em.fn_em_sync_positions(INT[]) SET plan_cache_mode TO 'force_generic_plan';

--------------DOWN
SET search_path TO device_em, public;

ALTER FUNCTION device_em.fn_em_sync_positions(INT[]) RESET plan_cache_mode;
