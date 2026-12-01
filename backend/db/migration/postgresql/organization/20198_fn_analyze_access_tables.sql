--------------UP
-- One home for the table list the access rebuild reads. p_only_missing
-- analyzes just the tables that hold rows but have no statistics, which is
-- the state after a restore.
CREATE OR REPLACE FUNCTION organization.fn_analyze_access_tables(
    p_only_missing BOOLEAN DEFAULT FALSE
)
RETURNS TEXT[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_schemas CONSTANT TEXT[] := ARRAY[
        'device', 'organization', 'organization', 'organization',
        'organization', 'organization'
    ];
    v_tables CONSTANT TEXT[] := ARRAY[
        'list', 'group_members', 'location_assignments', 'locations',
        'tag_assignments', 'tags'
    ];
    v_done TEXT[] := ARRAY[]::TEXT[];
    v_has_rows BOOLEAN;
BEGIN
    FOR i IN 1 .. array_length(v_tables, 1) LOOP
        IF p_only_missing THEN
            CONTINUE WHEN EXISTS (
                SELECT 1 FROM pg_stats ps
                 WHERE ps.schemaname = v_schemas[i]
                   AND ps.tablename = v_tables[i]
            );
            EXECUTE format(
                'SELECT EXISTS (SELECT 1 FROM %I.%I)',
                v_schemas[i], v_tables[i]
            ) INTO v_has_rows;
            CONTINUE WHEN NOT v_has_rows;
        END IF;
        EXECUTE format('ANALYZE %I.%I', v_schemas[i], v_tables[i]);
        v_done := v_done || (v_schemas[i] || '.' || v_tables[i]);
    END LOOP;
    RETURN v_done;
END;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_analyze_access_tables(BOOLEAN);
