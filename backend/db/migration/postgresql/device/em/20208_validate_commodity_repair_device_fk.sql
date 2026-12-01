--------------UP
ALTER TABLE device_em.commodity_repair
    VALIDATE CONSTRAINT commodity_repair_device_org_fk;

--------------DOWN
-- Validation is not undone; the constraint stays enforced either way.
SELECT 1;
