--------------UP
-- Which device spent a use of an enrollment link, written in the consume
-- statement. After an operator accepts that device, the same link re-admits
-- only that device, so it reconnects after a restart without a new link.
CREATE TABLE IF NOT EXISTS organization.device_ingress_enrollment_use (
    token_id             uuid NOT NULL
        REFERENCES organization.device_ingress_enrollment_token(id)
        ON DELETE CASCADE,
    organization_id      VARCHAR(120) NOT NULL
        REFERENCES organization.profile(id) ON DELETE CASCADE,
    reported_external_id text NOT NULL,
    observed_transport   text NOT NULL,
    used_at              timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (token_id, reported_external_id)
);

-- Accept looks the uses of a device up within its org.
CREATE INDEX IF NOT EXISTS device_ingress_enrollment_use_org_device_idx
    ON organization.device_ingress_enrollment_use
       (organization_id, reported_external_id, used_at DESC);

--------------DOWN
DROP INDEX IF EXISTS organization.device_ingress_enrollment_use_org_device_idx;
DROP TABLE IF EXISTS organization.device_ingress_enrollment_use;
