--------------UP
ALTER TABLE organization.fm_scoped_pats ADD COLUMN IF NOT EXISTS service_user_binding jsonb;
CREATE TABLE IF NOT EXISTS organization.service_user_token_fence (
    user_id text PRIMARY KEY,
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
    operation_id uuid,
    target_organization_id text,
    confirmed_organization_id text,
    CONSTRAINT service_user_token_fence_pending CHECK (
        (operation_id IS NULL) = (target_organization_id IS NULL)
    )
);

CREATE OR REPLACE FUNCTION organization.fn_service_user_token_snapshot(p_user_id text)
RETURNS TABLE(result jsonb) LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('generation', COALESCE(f.generation, 0)::text,
        'pending', f.operation_id IS NOT NULL)
    FROM (VALUES (1)) marker(value)
    LEFT JOIN organization.service_user_token_fence f ON f.user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION organization.fn_service_user_move_begin(
    p_user_id text, p_operation_id uuid, p_organization_id text
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE fence organization.service_user_token_fence; tenant text; writable jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('service-user-move-deletion',0));
    INSERT INTO organization.service_user_token_fence(user_id) VALUES (p_user_id)
        ON CONFLICT DO NOTHING;
    SELECT * INTO fence FROM organization.service_user_token_fence
        WHERE user_id = p_user_id FOR UPDATE;
    IF fence.operation_id IS NOT NULL THEN
        RETURN QUERY SELECT jsonb_build_object('error', 'service_user_move_pending');
        RETURN;
    END IF;
    FOR tenant IN SELECT DISTINCT value FROM unnest(ARRAY[fence.confirmed_organization_id,p_organization_id]) value WHERE value IS NOT NULL ORDER BY value LOOP
        SELECT checked.result INTO writable FROM organization.fn_deletion_writable(tenant) checked;
        IF writable->>'writable' IS DISTINCT FROM 'true' THEN
            RETURN QUERY SELECT jsonb_build_object('error','organization_deletion_fenced'); RETURN;
        END IF;
    END LOOP;
    UPDATE organization.service_user_token_fence
        SET generation = generation + 1, operation_id = p_operation_id,
            target_organization_id = p_organization_id
        WHERE user_id = p_user_id;
    RETURN QUERY SELECT jsonb_build_object('generation', (fence.generation + 1)::text);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_service_user_move_end(
    p_user_id text, p_operation_id uuid, p_confirmed boolean
) RETURNS TABLE(result jsonb) LANGUAGE plpgsql AS $$
DECLARE changed integer;
BEGIN
    UPDATE organization.service_user_token_fence
        SET confirmed_organization_id = CASE WHEN p_confirmed
                THEN target_organization_id ELSE confirmed_organization_id END,
            operation_id = NULL, target_organization_id = NULL
        WHERE user_id = p_user_id AND operation_id = p_operation_id;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN QUERY SELECT jsonb_build_object('ended', changed = 1);
END;
$$;

CREATE OR REPLACE FUNCTION organization.fn_service_user_token_commit(
    p_user_id text, p_generation text, p_organization_id text
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE fence organization.service_user_token_fence; writable jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('service-user-move-deletion',0));
    INSERT INTO organization.service_user_token_fence(user_id) VALUES (p_user_id)
        ON CONFLICT DO NOTHING;
    SELECT * INTO fence FROM organization.service_user_token_fence
        WHERE user_id = p_user_id FOR UPDATE;
    SELECT checked.result INTO writable FROM organization.fn_deletion_writable(p_organization_id) checked;
    RETURN writable->>'writable' = 'true' AND fence.generation::text = p_generation AND fence.operation_id IS NULL
        AND (fence.confirmed_organization_id IS NULL
            OR fence.confirmed_organization_id = p_organization_id);
END;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_service_user_token_commit(text, text, text);
DROP FUNCTION IF EXISTS organization.fn_service_user_move_end(text, uuid, boolean);
DROP FUNCTION IF EXISTS organization.fn_service_user_move_begin(text, uuid, text);
DROP FUNCTION IF EXISTS organization.fn_service_user_token_snapshot(text);
DROP TABLE IF EXISTS organization.service_user_token_fence;
