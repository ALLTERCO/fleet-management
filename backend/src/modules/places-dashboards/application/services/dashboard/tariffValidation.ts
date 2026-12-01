// Pure tariff validators; the JSON schema covers shape, these cover cross-field semantics

import {isValidTimezone} from '@platform/shared/services/isoData';

import {
    checkWeekendOverride,
    checkWindowsForMode
} from '../../utils/placesDashboardsTariffValidation.util';

import type {ValidationFailure} from '../../types/placesDashboardsTariffValidation.types';
import type {ValidateInput} from '../../types/placesDashboardsTariffValidationDashboard.types';

// Tariff timezone validity is the shared IANA check — single source in isoData.
export function isValidTariffTimezone(value: string): boolean {
    return isValidTimezone(value);
}

// Semantic rules the JSON schema cannot express: timezone, mode, windows, weekend override
export function validateTariffSettings(
    input: ValidateInput
): ValidationFailure | null {
    const tzError = checkTimezone(input.tariffTimezone);
    if (tzError) return tzError;

    const modeError = checkWindowsForMode(input);
    if (modeError) return modeError;

    const weekendError = checkWeekendOverride(input);
    if (weekendError) return weekendError;

    return null;
}

function checkTimezone(tz: string | null): ValidationFailure | null {
    if (tz === null) return null; // optional; backfill handles rows saved without it
    if (!isValidTariffTimezone(tz)) {
        return {error: 'tariff_invalid_timezone', field: 'tariffTimezone'};
    }
    return null;
}
