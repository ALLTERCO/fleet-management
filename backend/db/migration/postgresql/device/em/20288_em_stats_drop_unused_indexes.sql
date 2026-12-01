--------------UP
SET search_path TO device_em, public;

-- No read needs them: every reader plans on (device, ts) or (device, tag, ts) with them gone, and each raw insert
-- stops maintaining them (the six-column index alone was over half of a day's raw index size).
DROP INDEX IF EXISTS device_em.device_em__stats_dedup;
DROP INDEX IF EXISTS device_em.device_em__stats_device;

--------------DOWN
SET search_path TO device_em, public;

CREATE INDEX IF NOT EXISTS device_em__stats_device ON device_em.stats USING btree (device);
CREATE INDEX IF NOT EXISTS device_em__stats_dedup
    ON device_em.stats (device, tag, domain, phase, channel, ts);
