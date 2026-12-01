--------------UP
-- A disconnect written straight to PostgreSQL (Redis down) can land before
-- its connection row, which may still wait in the Redis stream. It waits
-- here until that row exists; both writers apply it after their own commit.
-- No profile foreign key: the close may arrive before the connection insert
-- creates the profile, and retention cleanup removes rows that never match.
CREATE TABLE IF NOT EXISTS organization.device_ingress_pending_disconnect (
    id                uuid PRIMARY KEY,
    organization_id   VARCHAR(120) NOT NULL,
    disconnect_reason text NOT NULL,
    disconnected_at   timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS device_ingress_pending_disconnect_at_idx
    ON organization.device_ingress_pending_disconnect (disconnected_at);

--------------DOWN
-- Loses only disconnect times whose connection row never arrived.
DROP TABLE IF EXISTS organization.device_ingress_pending_disconnect;
