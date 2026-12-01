--------------UP
SET search_path TO public;

-- A group belongs to one organization, so the open-group key is per organization.
CREATE UNIQUE INDEX IF NOT EXISTS delivery_group_unresolved_org_key
    ON notifications.delivery_group (organization_id, group_key_hash)
    WHERE state IN ('open','flushed');

--------------DOWN
DROP INDEX IF EXISTS notifications.delivery_group_unresolved_org_key;
