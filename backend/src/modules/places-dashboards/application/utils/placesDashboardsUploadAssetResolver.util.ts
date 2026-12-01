import * as path from 'node:path';

export function splitAssetPath(raw: string): string[] | null {
    const parts = raw.split('/').filter(Boolean);
    if (parts.length === 0 || parts.length > 2) return null;
    for (const part of parts) {
        if (
            part !== path.basename(part) ||
            part === '.' ||
            part === '..' ||
            !/^[a-zA-Z0-9@._-]+$/.test(part)
        ) {
            return null;
        }
    }
    return parts;
}

export function extensionAllowed(
    file: string,
    allowed: ReadonlySet<string>
): boolean {
    return allowed.has(path.extname(file).toLowerCase());
}
