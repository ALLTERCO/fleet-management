--------------UP
SET search_path TO public;

-- The org-scoped index from 20202 replaces it; keeping it would still block
-- two organizations with the same hash.
DROP INDEX IF EXISTS notifications.delivery_group_unresolved_key;

--------------DOWN
-- Fails if two organizations now hold the same open hash; resolve those groups first.
CREATE UNIQUE INDEX IF NOT EXISTS delivery_group_unresolved_key
    ON notifications.delivery_group (group_key_hash)
    WHERE state IN ('open','flushed');
