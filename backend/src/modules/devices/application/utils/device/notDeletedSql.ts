// A device Device.Delete marked is gone for every reader until its purge
// removes the row; a retired device stays readable. One predicate for both rules.
export function notDeletedSql(alias: string): string {
    return `${alias}.purge_due_at IS NULL`;
}
