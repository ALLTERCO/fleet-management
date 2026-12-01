--------------UP
SET search_path TO public;

-- Locks keep the checked policy and its cascade children unchanged until the
-- write commits; children of any organization are returned so it can refuse.
CREATE OR REPLACE FUNCTION notifications.fn_routing_policy_lock_tree(
    p_organization_id VARCHAR,
    p_policy_id       BIGINT
)
RETURNS SETOF notifications.routing_policies
LANGUAGE sql
AS $$
    WITH RECURSIVE tree AS (
        SELECT root.id
          FROM notifications.routing_policies root
         WHERE root.organization_id = p_organization_id
           AND root.id = p_policy_id
        UNION
        SELECT child.id
          FROM notifications.routing_policies child
          JOIN tree ON child.parent_policy_id = tree.id
    )
    SELECT rp.*
      FROM notifications.routing_policies rp
     WHERE rp.id IN (SELECT tree.id FROM tree)
     ORDER BY rp.id
       FOR UPDATE OF rp;
$$;

--------------DOWN
SET search_path TO public;

DROP FUNCTION IF EXISTS notifications.fn_routing_policy_lock_tree(VARCHAR, BIGINT);
