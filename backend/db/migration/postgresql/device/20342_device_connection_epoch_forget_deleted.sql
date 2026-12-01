--------------UP
-- connection_epoch has no foreign key (a claim runs before the device.list
-- row exists), so a deleted device's row stayed forever. A trigger covers
-- every delete path. An identity hold stays until it ends; a hardware
-- replacement clears the staging row's external id before deleting it.
-- No stripe lock: strict writers take it before device.list rows, so taking
-- it here, after the deleted row, could deadlock.
CREATE OR REPLACE FUNCTION device.fn_connection_epoch_forget_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    DELETE FROM device.connection_epoch c
     WHERE c.shelly_id = OLD.external_id
       AND NOT COALESCE(c.identity_hold_until > now(), false);
    RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER device_list_forget_connection_epoch
AFTER DELETE ON device.list
FOR EACH ROW EXECUTE FUNCTION device.fn_connection_epoch_forget_deleted();

--------------DOWN
DROP TRIGGER IF EXISTS device_list_forget_connection_epoch ON device.list;
DROP FUNCTION IF EXISTS device.fn_connection_epoch_forget_deleted();
