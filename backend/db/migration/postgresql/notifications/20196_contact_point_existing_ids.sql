--------------UP
SET search_path TO public;

-- Which of these ids exist in the organization, in one read per kind. A policy
-- save checks every channel and destination group it names with these.
CREATE OR REPLACE FUNCTION notifications.fn_channel_existing_ids(
    p_organization_id VARCHAR,
    p_ids             INTEGER[]
)
RETURNS TABLE (id INTEGER)
LANGUAGE sql
STABLE
AS $$
    SELECT c.id
      FROM notifications.channels c
     WHERE c.organization_id = p_organization_id
       AND c.id = ANY(p_ids);
$$;

CREATE OR REPLACE FUNCTION notifications.fn_destination_existing_ids(
    p_organization_id VARCHAR,
    p_ids             INTEGER[]
)
RETURNS TABLE (id INTEGER)
LANGUAGE sql
STABLE
AS $$
    SELECT d.id
      FROM notifications.destination_groups d
     WHERE d.organization_id = p_organization_id
       AND d.id = ANY(p_ids);
$$;

--------------DOWN
SET search_path TO public;

DROP FUNCTION IF EXISTS notifications.fn_destination_existing_ids(VARCHAR, INTEGER[]);
DROP FUNCTION IF EXISTS notifications.fn_channel_existing_ids(VARCHAR, INTEGER[]);
