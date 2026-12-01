// The subjects (devices, locations, groups) a membership write resolved to. Types only; no runtime code.

export interface ResolvedSubjects {
    shellyIDs: readonly string[];
    locationIds: readonly number[];
    groupIds: readonly number[];
}
