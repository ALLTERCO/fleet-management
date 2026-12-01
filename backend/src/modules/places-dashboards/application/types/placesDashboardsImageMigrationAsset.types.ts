export interface LegacyRow {
    organization_id: string;
    value: string;
    pk_a: string;
    pk_b?: string;
}

export interface TableSpec {
    name: string;
    // Origin tag applied to assets registered from this table.
    context: string;
    selectSql: string;
    updateSql: (
        uuid: string,
        row: LegacyRow
    ) => {sql: string; params: unknown[]};
}
