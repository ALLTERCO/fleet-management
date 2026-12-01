--------------UP
-- First time this device connected with a credential. Once set, enforce_new no
-- longer lets a credential-less socket in under the device id, so an approved
-- id cannot fall back to the weaker path. NULL means it never proved itself.
ALTER TABLE device.list
    ADD COLUMN IF NOT EXISTS credential_proven_at timestamptz;

--------------DOWN
ALTER TABLE device.list
    DROP COLUMN IF EXISTS credential_proven_at;
