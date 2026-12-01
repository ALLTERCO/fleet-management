--------------UP
CREATE TABLE notifications.system_health_publication_cursors (
    organization_id VARCHAR NOT NULL,
    rule_id INTEGER NOT NULL REFERENCES notifications.alert_rules(id) ON DELETE CASCADE,
    check_name VARCHAR NOT NULL,
    publication_sequence BIGINT NOT NULL CHECK (publication_sequence > 0),
    PRIMARY KEY (organization_id, rule_id, check_name)
);
CREATE INDEX IF NOT EXISTS system_health_publication_sequence_idx
    ON notifications.system_health_publication_cursors (publication_sequence DESC);

CREATE FUNCTION notifications.fn_system_health_publication_claim(
    p_organization_id VARCHAR,
    p_rule_id INTEGER,
    p_check_name VARCHAR,
    p_publication_sequence BIGINT
) RETURNS TABLE (accepted BOOLEAN)
LANGUAGE sql AS $$
    WITH claimed AS (
        INSERT INTO notifications.system_health_publication_cursors AS cursor
            (organization_id, rule_id, check_name, publication_sequence)
        SELECT p_organization_id, p_rule_id, p_check_name, p_publication_sequence
          FROM notifications.alert_rules
         WHERE id = p_rule_id AND organization_id = p_organization_id
        ON CONFLICT (organization_id, rule_id, check_name) DO UPDATE
            SET publication_sequence = EXCLUDED.publication_sequence
            WHERE cursor.publication_sequence < EXCLUDED.publication_sequence
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM claimed);
$$;

CREATE FUNCTION notifications.fn_system_health_publication_sequence_max()
RETURNS TABLE (publication_sequence BIGINT)
LANGUAGE sql STABLE AS $$
    SELECT COALESCE((
        SELECT publication_sequence
          FROM notifications.system_health_publication_cursors
         ORDER BY publication_sequence DESC LIMIT 1
    ), 0::BIGINT);
$$;

--------------DOWN
DROP FUNCTION notifications.fn_system_health_publication_sequence_max();
DROP FUNCTION notifications.fn_system_health_publication_claim(VARCHAR, INTEGER, VARCHAR, BIGINT);
DROP TABLE notifications.system_health_publication_cursors;
