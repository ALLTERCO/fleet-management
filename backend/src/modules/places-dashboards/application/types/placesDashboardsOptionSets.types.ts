/** Keys passed to listKinds() so the frontend knows which option set to show. */
export type ExtensibleOptionSetKey =
    | 'siteType'
    | 'buildingType'
    | 'roomType'
    | 'operationalTier'
    | 'complianceTag'
    | 'accessProcedure'
    | 'regulatoryZone'
    | 'energyCertification'
    | 'contactRole';

/** Returned via Location.ListKinds so the UI picks combobox, strict dropdown or free text */
export interface OptionSetDescriptor {
    /** Field key on the form. */
    field: string;
    /** 'enum' = strict dropdown, 'combobox' = pick or type, 'iso' = canonical list. */
    kind: 'enum' | 'combobox' | 'iso';
    /** For huge ISO lists (timezone, currency) only the length ships; the UI fetches them apart */
    values: readonly string[];
    /** If true the UI may offer Add custom; custom values must match ENUM_VALUE_RE on submit */
    allowCustom: boolean;
    /** True when the field takes an array of values (multi-select). */
    multi: boolean;
}
