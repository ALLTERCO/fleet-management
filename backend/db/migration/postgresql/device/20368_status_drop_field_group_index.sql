--------------UP
-- No reader: test3 idx_scan 0 on every device.status chunk, no field_group filter in src/frontend/packages/deploy, and the env-history LIKE reads (id).
DROP INDEX IF EXISTS device.device__status_id_field_group_ts;
--------------DOWN
CREATE INDEX IF NOT EXISTS device__status_id_field_group_ts
    ON device.status
    USING btree (id, field_group, ts DESC);
