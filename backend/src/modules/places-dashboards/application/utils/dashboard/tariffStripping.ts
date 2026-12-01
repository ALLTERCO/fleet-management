// Only fields the active tariff mode uses are persisted; no stale windows on a single row

import type {TariffMode, TariffWindow} from '@contracts/dashboard';

interface StripInput {
    tariffMode: TariffMode;
    tariffWindows: TariffWindow[] | null | undefined;
    tariffWeekendOverride: TariffWindow[] | null | undefined;
    tariffHolidays: string[] | null | undefined;
}

interface StrippedTariff {
    tariffWindows: TariffWindow[] | null;
    tariffWeekendOverride: TariffWindow[] | null;
    tariffHolidays: string[] | null;
}

export function stripIgnoredTariffFields(input: StripInput): StrippedTariff {
    if (input.tariffMode === 'single') return allNull();
    return {
        tariffWindows:
            input.tariffMode === 'tou' ? (input.tariffWindows ?? null) : null,
        tariffWeekendOverride: input.tariffWeekendOverride ?? null,
        tariffHolidays: input.tariffHolidays ?? null
    };
}

function allNull(): StrippedTariff {
    return {
        tariffWindows: null,
        tariffWeekendOverride: null,
        tariffHolidays: null
    };
}
