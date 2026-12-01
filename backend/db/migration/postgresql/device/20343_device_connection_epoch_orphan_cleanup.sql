--------------UP
-- One-off: epoch rows of devices deleted before the delete trigger existed.
-- Only released rows with no identity hold go; a connected device (owner set)
-- or one waiting for admission keeps its row. A later connect recreates it.
DELETE FROM device.connection_epoch c
 WHERE c.owner_id IS NULL
   AND NOT COALESCE(c.identity_hold_until > now(), false)
   AND NOT EXISTS (
       SELECT 1 FROM device.list d WHERE d.external_id = c.shelly_id
   );

--------------DOWN
-- Nothing to restore: a deleted row is recreated by the device's next connect.
SELECT 1;
