--------------UP
ALTER TABLE organization.profile ADD COLUMN IF NOT EXISTS country_code VARCHAR(2);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'organization.profile'::regclass
          AND conname = 'profile_country_code_chk'
    ) THEN
        ALTER TABLE organization.profile ADD CONSTRAINT profile_country_code_chk
            CHECK (country_code ~ '^[A-Z]{2}$') NOT VALID;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION organization.fn_profile_get_v2(p_id VARCHAR)
RETURNS SETOF organization.profile
LANGUAGE sql
AS $$
    SELECT * FROM organization.profile WHERE id = p_id;
$$;

CREATE OR REPLACE FUNCTION organization.fn_profile_update_v2(
    p_id                     VARCHAR,
    p_display_name           VARCHAR DEFAULT NULL,
    p_clear_display_name     BOOLEAN DEFAULT FALSE,
    p_timezone_default       VARCHAR DEFAULT NULL,
    p_clear_timezone         BOOLEAN DEFAULT FALSE,
    p_locale_default         VARCHAR DEFAULT NULL,
    p_clear_locale           BOOLEAN DEFAULT FALSE,
    p_currency_default       VARCHAR DEFAULT NULL,
    p_clear_currency         BOOLEAN DEFAULT FALSE,
    p_unit_system_default    VARCHAR DEFAULT NULL,
    p_clear_unit_system      BOOLEAN DEFAULT FALSE,
    p_brand_initials         VARCHAR DEFAULT NULL,
    p_clear_brand_initials   BOOLEAN DEFAULT FALSE,
    p_brand_color            VARCHAR DEFAULT NULL,
    p_clear_brand_color      BOOLEAN DEFAULT FALSE,
    p_metadata               JSONB   DEFAULT NULL,
    p_country_code           VARCHAR DEFAULT NULL,
    p_clear_country          BOOLEAN DEFAULT FALSE
)
RETURNS SETOF organization.profile
LANGUAGE plpgsql
AS $$
BEGIN
    -- Reuse the existing locked update so metadata merge and country save are atomic.
    PERFORM organization.fn_profile_update(
        p_id => p_id,
        p_display_name => p_display_name,
        p_clear_display_name => p_clear_display_name,
        p_timezone_default => p_timezone_default,
        p_clear_timezone => p_clear_timezone,
        p_locale_default => p_locale_default,
        p_clear_locale => p_clear_locale,
        p_currency_default => p_currency_default,
        p_clear_currency => p_clear_currency,
        p_unit_system_default => p_unit_system_default,
        p_clear_unit_system => p_clear_unit_system,
        p_brand_initials => p_brand_initials,
        p_clear_brand_initials => p_clear_brand_initials,
        p_brand_color => p_brand_color,
        p_clear_brand_color => p_clear_brand_color,
        p_metadata => p_metadata
    );
    IF p_clear_country OR p_country_code IS NOT NULL THEN
        UPDATE organization.profile
           SET country_code = CASE WHEN p_clear_country THEN NULL ELSE p_country_code END
         WHERE id = p_id;
    END IF;
    RETURN QUERY SELECT * FROM organization.fn_profile_get_v2(p_id);
END;
$$;

--------------DOWN
DROP FUNCTION IF EXISTS organization.fn_profile_update_v2(
    VARCHAR, VARCHAR, BOOLEAN, VARCHAR, BOOLEAN, VARCHAR, BOOLEAN,
    VARCHAR, BOOLEAN, VARCHAR, BOOLEAN, VARCHAR, BOOLEAN, VARCHAR, BOOLEAN,
    JSONB, VARCHAR, BOOLEAN
);
DROP FUNCTION IF EXISTS organization.fn_profile_get_v2(VARCHAR);
-- Retain the additive column and country values so reapplying preserves user data.
