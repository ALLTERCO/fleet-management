export interface ScopeDevice {
    id: number;
    entities: ReadonlyArray<{id: string | number; type: string}>;
}
