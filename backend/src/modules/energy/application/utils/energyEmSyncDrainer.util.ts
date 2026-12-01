export function sqlstateOf(error: unknown): string | null {
    const code = (error as {code?: unknown} | null)?.code;
    return typeof code === 'string' ? code : null;
}
