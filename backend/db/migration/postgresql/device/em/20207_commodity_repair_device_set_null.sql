--------------UP
-- A device delete keeps its repair audit rows and only drops the device link,
-- like the event and audit logs. organization_id stays set for tenant scope.
ALTER TABLE device_em.commodity_repair
    ALTER COLUMN device DROP NOT NULL;

ALTER TABLE device_em.commodity_repair
    DROP CONSTRAINT IF EXISTS commodity_repair_device_org_fk;

ALTER TABLE device_em.commodity_repair
    ADD CONSTRAINT commodity_repair_device_org_fk FOREIGN KEY (
        organization_id, device
    ) REFERENCES device.list (organization_id, id)
        ON DELETE SET NULL (device) NOT VALID;

--------------DOWN
-- The old schema cannot hold a repair without a device. Keep those rows in
-- the rollback archive that 20049 never drops, then restore the old rule.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM device_em.commodity_repair repair
          JOIN device_em.commodity_repair_archive_20049 archive
            ON archive.repair_id = repair.id
         WHERE repair.device IS NULL
           AND archive.payload IS DISTINCT FROM to_jsonb(repair)
    ) THEN
        RAISE EXCEPTION
            'commodity repair archive identity collision; refusing to overwrite immutable audit payload';
    END IF;
END;
$$;

INSERT INTO device_em.commodity_repair_archive_20049 (
    repair_id, organization_id, payload, archived_at
)
SELECT repair.id, repair.organization_id, to_jsonb(repair), now()
  FROM device_em.commodity_repair repair
 WHERE repair.device IS NULL
ON CONFLICT (repair_id) DO NOTHING;

DELETE FROM device_em.commodity_repair WHERE device IS NULL;

ALTER TABLE device_em.commodity_repair
    DROP CONSTRAINT IF EXISTS commodity_repair_device_org_fk;

ALTER TABLE device_em.commodity_repair
    ADD CONSTRAINT commodity_repair_device_org_fk FOREIGN KEY (
        organization_id, device
    ) REFERENCES device.list (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE device_em.commodity_repair
    ALTER COLUMN device SET NOT NULL;
