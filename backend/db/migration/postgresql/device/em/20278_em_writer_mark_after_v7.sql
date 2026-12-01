--------------UP
-- The history writer was redefined after its mark (20270, 20275); its inline SET keeps the mark, this states it after the newest definition.
SET search_path TO device_em, public;

ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7 SET fm.energy_writer = 'app';

--------------DOWN
SET search_path TO device_em, public;

-- The definitions before this file set the same mark inline, so the state stays as it was.
ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7 SET fm.energy_writer = 'app';
