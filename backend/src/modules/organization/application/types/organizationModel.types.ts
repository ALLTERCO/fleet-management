export interface ProfileRow {
    id: string;
    name: string | null;
    display_name: string | null;
    country_code: string | null;
    timezone_default: string | null;
    locale_default: string | null;
    currency_default: string | null;
    unit_system_default: string | null;
    brand_initials: string | null;
    brand_color: string | null;
    metadata: Record<string, unknown> | null;
}
