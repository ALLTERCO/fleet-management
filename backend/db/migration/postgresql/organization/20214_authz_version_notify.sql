--------------UP
-- Announce each authz_version bump on commit; txid lets processes dedupe one change.
CREATE OR REPLACE FUNCTION organization.notify_authz_version() RETURNS trigger AS $$
BEGIN
    PERFORM pg_notify('fm_authz_version', NEW.id || ':' || txid_current());
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS profile_authz_version_notify ON organization.profile;
CREATE TRIGGER profile_authz_version_notify
    AFTER UPDATE OF authz_version ON organization.profile
    FOR EACH ROW
    WHEN (OLD.authz_version IS DISTINCT FROM NEW.authz_version)
    EXECUTE FUNCTION organization.notify_authz_version();

--------------DOWN
DROP TRIGGER IF EXISTS profile_authz_version_notify ON organization.profile;
DROP FUNCTION IF EXISTS organization.notify_authz_version();
