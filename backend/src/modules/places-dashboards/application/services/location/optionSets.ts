// Tiers: ISO-validated canonical, env-extensible (FM_LOCATION_*), regex-only free text

import {envCsv, envOptionalStr} from '@platform/config/envReader';
import {
    IANA_TIMEZONES,
    ISO_COUNTRY_CODES,
    ISO_CURRENCY_CODES
} from '@platform/shared/services/isoData';

import {
    ENV_KEY,
    isValidEnumValue
} from '../../utils/placesDashboardsOptionSets.util';
import {DEFAULTS} from '../../utils/placesDashboardsOptionSetsLocation.util';

import type {
    ExtensibleOptionSetKey,
    OptionSetDescriptor
} from '../../types/placesDashboardsOptionSets.types';

/** Snapshot of the effective option list for a key. */
export function extensibleOptions(
    key: ExtensibleOptionSetKey
): readonly string[] {
    const envKey = ENV_KEY[key];
    if (envOptionalStr(envKey) === undefined) return DEFAULTS[key];
    return envCsv(envKey, DEFAULTS[key]);
}

/** Build the full option-set descriptor map for the frontend. */
export function allOptionSetDescriptors(): Record<string, OptionSetDescriptor> {
    return {
        countryCode: {
            field: 'countryCode',
            kind: 'iso',
            values: ISO_COUNTRY_CODES,
            allowCustom: false,
            multi: false
        },
        currency: {
            field: 'currency',
            kind: 'iso',
            values: ISO_CURRENCY_CODES,
            allowCustom: false,
            multi: false
        },
        timezone: {
            field: 'timezone',
            kind: 'iso',
            values: IANA_TIMEZONES,
            // Custom allowed: picker omits valid aliases (UTC, Asia/Kolkata); isValidTimezone gates
            allowCustom: true,
            multi: false
        },
        siteType: comboboxFor('siteType', false),
        buildingType: comboboxFor('buildingType', false),
        roomType: comboboxFor('roomType', false),
        operationalTier: comboboxFor('operationalTier', false),
        complianceTag: comboboxFor('complianceTag', true),
        accessProcedure: comboboxFor('accessProcedure', false),
        regulatoryZone: comboboxFor('regulatoryZone', false),
        energyCertification: comboboxFor('energyCertification', false),
        contactRole: comboboxFor('contactRole', false)
    };
}

function comboboxFor(
    key: ExtensibleOptionSetKey,
    multi: boolean
): OptionSetDescriptor {
    return {
        field: key,
        kind: 'combobox',
        values: extensibleOptions(key),
        allowCustom: true,
        multi
    };
}

/** Validate a single value against an extensible option set. */
export function isValidExtensibleValue(
    key: ExtensibleOptionSetKey,
    value: string
): boolean {
    if (extensibleOptions(key).includes(value)) return true;
    // Custom values are allowed but must be safe per ENUM_VALUE_RE.
    return isValidEnumValue(value);
}
