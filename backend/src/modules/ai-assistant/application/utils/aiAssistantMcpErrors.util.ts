function escapePointerToken(token: string): string {
    return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

// rpc/validation.ts forms: a.b[0].c, root for the whole value, from..to for a range
export function fieldPointers(field: string): string[] {
    if (field === '(root)' || field === '') return [''];
    return field
        .split('..')
        .map((side) =>
            [...side.matchAll(/\[(\d+)\]|([^.[\]]+)/g)]
                .map((match) => `/${escapePointerToken(match[1] ?? match[2])}`)
                .join('')
        );
}

export function isFieldError(
    value: unknown
): value is {field: string; code: string} {
    const entry = value as {field?: unknown; code?: unknown} | null;
    return typeof entry?.field === 'string' && typeof entry?.code === 'string';
}

export function rpcCodeOf(error: unknown): number | undefined {
    const code = (error as {code?: unknown} | null)?.code;
    return typeof code === 'number' ? code : undefined;
}
