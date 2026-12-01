/** The tariff namespace and its method names, as clients send them. */
export const TARIFF_RPC = {
    namespace: 'tariff',
    method: {
        Describe: 'Describe',
        List: 'List',
        Get: 'Get',
        BillingPeriods: 'BillingPeriods',
        BillingPeriodAt: 'BillingPeriodAt',
        ListAssignments: 'ListAssignments',
        ResolveAssignments: 'ResolveAssignments',
        ResolvePricing: 'ResolvePricing',
        Add: 'Add',
        Update: 'Update',
        Delete: 'Delete',
        Assign: 'Assign',
        SetLiveSource: 'SetLiveSource',
        WriteComponents: 'WriteComponents'
    }
} as const;

/** The gasConversion namespace and its method names, as clients send them. */
export const GAS_CONVERSION_RPC = {
    namespace: 'gasConversion',
    method: {
        Describe: 'Describe',
        UpsertZone: 'UpsertZone',
        UpsertProfile: 'UpsertProfile',
        AddCalorificValue: 'AddCalorificValue',
        ListZones: 'ListZones',
        ListProfiles: 'ListProfiles',
        ListCalorificValues: 'ListCalorificValues'
    }
} as const;
