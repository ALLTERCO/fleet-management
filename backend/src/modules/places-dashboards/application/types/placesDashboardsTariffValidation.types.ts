type TariffValidationError =
    | 'tariff_windows_required'
    | 'tariff_windows_invalid_time_format'
    | 'tariff_windows_overlap'
    | 'tariff_windows_gap'
    | 'tariff_windows_empty_or_too_many'
    | 'tariff_invalid_timezone'
    | 'tariff_weekend_override_only_on_split_modes';

export interface ValidationFailure {
    error: TariffValidationError;
    field?: string;
}
