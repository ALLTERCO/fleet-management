/** Form groupings — drives section headers / accordion layout. */
export type FieldGroup =
    | 'identity'
    | 'physical'
    | 'contact'
    | 'hours'
    | 'compliance'
    | 'operational'
    | 'environmental'
    | 'custom';

/** Input widget hint. Frontend picks the control. */
type FieldWidget =
    | 'text' // plain input
    // numeric input
    | 'number'
    | 'iso' // strict dropdown from a canonical ISO list
    // env-extensible dropdown, custom allowed
    | 'combobox'
    | 'multiCombobox' // same, but multi-select
    // nested {streetName,streetNumber,city,region,postalCode,countryCode}
    | 'address'
    | 'geo' // nested object with lat and lng
    // nested {name, role, email, phone, afterHours}
    | 'contact'
    | 'operatingHours' // weekday grid
    // nested {tempMin/Max, humidityMin/Max}
    | 'environmentalSetpoint'
    | 'keyValue';

// open bag of named settings, one row per entry

export interface FieldDescriptor {
    key: string;
    label: string;
    description: string;
    group: FieldGroup;
    widget: FieldWidget;
    /** Name of an OptionSetDescriptor returned in ListKinds.optionSets. */
    optionSet?: string;
    /** Client-side hint (backend already enforces min/max/pattern via JSON schema). */
    min?: number;
    max?: number;
    pattern?: string;
    /** Displayed next to the input — "m²", "°C", "%", etc. */
    unit?: string;
    placeholder?: string;
}
