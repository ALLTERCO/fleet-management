--------------UP
-- The completeness check reads the ranges it resolved this run to hide their still-missing remainders;
-- without this index that read scanned the whole table once per channel.
CREATE INDEX CONCURRENTLY IF NOT EXISTS em_incomplete_range_resolved
    ON device_em.em_incomplete_range (device, channel, resolved_at)
    WHERE resolved_at IS NOT NULL;

--------------DOWN
DROP INDEX IF EXISTS device_em.em_incomplete_range_resolved;
