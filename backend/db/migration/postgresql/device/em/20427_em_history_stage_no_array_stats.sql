--------------UP
-- Autoanalyze ran on the history stage queue about every 2 minutes and detoasted its reading arrays to build
-- column statistics that no query reads: the queue is only looked up by device, channel, id and span. A
-- statistics target of 0 makes ANALYZE skip these columns (analyze.c examine_attribute), so it no longer reads
-- their TOAST. Catalog only, no stored row changes. Research: report/local-ci/scale-tests/cpu/notes.md proposal 3.
ALTER TABLE device_em.em_history_stage
    ALTER COLUMN tag SET STATISTICS 0,
    ALTER COLUMN domain SET STATISTICS 0,
    ALTER COLUMN phase SET STATISTICS 0,
    ALTER COLUMN ts SET STATISTICS 0,
    ALTER COLUMN val SET STATISTICS 0,
    ALTER COLUMN period SET STATISTICS 0;
--------------DOWN
ALTER TABLE device_em.em_history_stage
    ALTER COLUMN tag SET STATISTICS DEFAULT,
    ALTER COLUMN domain SET STATISTICS DEFAULT,
    ALTER COLUMN phase SET STATISTICS DEFAULT,
    ALTER COLUMN ts SET STATISTICS DEFAULT,
    ALTER COLUMN val SET STATISTICS DEFAULT,
    ALTER COLUMN period SET STATISTICS DEFAULT;
