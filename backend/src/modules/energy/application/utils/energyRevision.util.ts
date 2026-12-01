export const SLOT_MS = 15 * 60_000;

export function organizationIds(result: unknown): string[] {
    const rows =
        result &&
        typeof result === 'object' &&
        'rows' in result &&
        Array.isArray(result.rows)
            ? result.rows
            : [];
    return rows.flatMap((row) =>
        typeof row?.organization_id === 'string' ? [row.organization_id] : []
    );
}
