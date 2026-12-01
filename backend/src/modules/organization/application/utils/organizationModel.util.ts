import {DEFAULT_LOCALE} from '@platform/shared/utils/localeNumber';

import type {OrganizationProfilePatch} from '@contracts/organization';
import type {ResolvedOrganizationProfile} from '../../public/types/organization.types';
import type {ProfileRow} from '../types/organizationModel.types';

export const ORGANIZATION_DEFAULT_TIMEZONE = 'UTC';

export const ORGANIZATION_DEFAULT_LOCALE = DEFAULT_LOCALE;

export function rowToOrganizationProfile(
    row: ProfileRow
): ResolvedOrganizationProfile {
    return {
        id: row.id,
        name: row.name,
        displayName: row.display_name,
        countryCode: row.country_code,
        timezoneDefault: row.timezone_default ?? ORGANIZATION_DEFAULT_TIMEZONE,
        localeDefault: row.locale_default ?? ORGANIZATION_DEFAULT_LOCALE,
        currencyDefault: row.currency_default,
        unitSystemDefault: normalizeUnitSystem(row.unit_system_default),
        brandInitials: row.brand_initials,
        brandColor: row.brand_color,
        metadata: row.metadata ?? {}
    };
}

function normalizeUnitSystem(
    value: string | null
): 'metric' | 'imperial' | null {
    return value === 'metric' || value === 'imperial' ? value : null;
}

/** The `fn_profile_update_v2` arguments: a `null` field in the patch clears the stored value. */
export function profileUpdateParams(
    orgId: string,
    patch: OrganizationProfilePatch
) {
    const clearDisplay = patch.displayName === null;
    const clearTimezone = patch.timezoneDefault === null;
    const clearLocale = patch.localeDefault === null;
    const clearCurrency = patch.currencyDefault === null;
    const clearUnitSystem = patch.unitSystemDefault === null;
    const clearBrandInitials = patch.brandInitials === null;
    const clearBrandColor = patch.brandColor === null;

    return {
        p_id: orgId,
        p_country_code: patch.countryCode ?? null,
        p_clear_country: patch.countryCode === null,
        p_display_name: clearDisplay ? null : (patch.displayName ?? null),
        p_clear_display_name: clearDisplay,
        p_timezone_default: clearTimezone
            ? null
            : (patch.timezoneDefault ?? null),
        p_clear_timezone: clearTimezone,
        p_locale_default: clearLocale ? null : (patch.localeDefault ?? null),
        p_clear_locale: clearLocale,
        p_currency_default: clearCurrency
            ? null
            : (patch.currencyDefault ?? null),
        p_clear_currency: clearCurrency,
        p_unit_system_default: clearUnitSystem
            ? null
            : (patch.unitSystemDefault ?? null),
        p_clear_unit_system: clearUnitSystem,
        p_brand_initials: clearBrandInitials
            ? null
            : (patch.brandInitials ?? null),
        p_clear_brand_initials: clearBrandInitials,
        p_brand_color: clearBrandColor ? null : (patch.brandColor ?? null),
        p_clear_brand_color: clearBrandColor,
        p_metadata: patch.metadata ?? null
    };
}
