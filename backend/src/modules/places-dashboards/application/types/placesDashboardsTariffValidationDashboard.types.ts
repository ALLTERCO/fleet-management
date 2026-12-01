import type {TariffMode, TariffWindow} from '@contracts/dashboard';

export interface ValidateInput {
    tariffMode: TariffMode;
    tariffTimezone: string | null;
    tariffWindows: TariffWindow[] | null;
    tariffWeekendOverride: TariffWindow[] | null;
}
