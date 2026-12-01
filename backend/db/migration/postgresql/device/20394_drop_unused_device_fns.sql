--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: control access is set per device by fn_control_access_allow.
DROP FUNCTION IF EXISTS device.fn_control_access_allow_batch(INT[]);
--------------DOWN
-- from 6300_fn_control_access_allow_batch.sql
CREATE FUNCTION device.fn_control_access_allow_batch(
    p_ids INT[]
)
RETURNS void
AS
$$
BEGIN
    UPDATE device.list SET control_access = 3 WHERE id = ANY(p_ids);
END;
$$
LANGUAGE plpgsql;
