export function localFileReference(value: string): string | null {
    if (!/^(?:\/?uploads\/|\/api\/assets\/|files\/)/.test(value)) return null;
    const pathOnly = value.split(/[?#]/, 1)[0];
    const decoded = decodeURIComponent(pathOnly);
    if (
        decoded.split('/').some((part) => part === '.' || part === '..') ||
        decoded.includes('\\')
    )
        throw new Error('organization_export_invalid_file_reference');
    return decoded.startsWith('uploads/') ? `/${decoded}` : decoded;
}

export function* referencedFiles(value: unknown): Generator<string> {
    if (typeof value === 'string') {
        const text = value
            .replace(
                /&#(?:x([0-9a-f]+)|([0-9]+));?|&(sol|quot|apos|amp);/gi,
                (
                    entity,
                    hex: string | undefined,
                    decimal: string | undefined,
                    named: string | undefined
                ) => {
                    if (hex || decimal) {
                        const code = Number.parseInt(
                            hex ?? decimal!,
                            hex ? 16 : 10
                        );
                        return code > 0 && code <= 0x10ffff
                            ? String.fromCodePoint(code)
                            : entity;
                    }
                    return (
                        {sol: '/', quot: '"', apos: "'", amp: '&'} as Record<
                            string,
                            string
                        >
                    )[named!.toLowerCase()];
                }
            )
            .replace(/%2f/gi, '/');
        for (const match of text.matchAll(
            /(?:^|[\s"'`(<>=,])((?:\/?uploads\/|\/api\/assets\/|files\/)[^\s"'`<>()\]},;]+)/g
        )) {
            const ref = localFileReference(match[1]);
            if (ref) yield ref;
        }
    } else if (value && typeof value === 'object')
        for (const item of Object.values(value)) yield* referencedFiles(item);
}
