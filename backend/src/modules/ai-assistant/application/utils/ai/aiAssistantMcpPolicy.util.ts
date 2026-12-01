// State-free catalog-schema helpers shared by the MCP policy and its readers.

/** Pages by offset when the params schema declares offset; shared so fm_read and live tools agree */
export function pagesByOffset(paramsSchema: unknown): boolean {
    const props = (paramsSchema as {properties?: Record<string, unknown>})
        ?.properties;
    return !!props && 'offset' in props;
}

export function requireDottedMethod(
    input: Record<string, unknown> | undefined
): string {
    const name = String(input?.method ?? '')
        .trim()
        .toLowerCase();
    if (!name.includes('.')) throw new Error('method must be Namespace.Method');
    return name;
}
