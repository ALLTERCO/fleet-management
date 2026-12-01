export function decodedPath(pathname: string): string | undefined {
    try {
        return decodeURIComponent(pathname);
    } catch {
        return undefined;
    }
}

export function invalidBundle(): never {
    throw Object.assign(new Error('Invalid template review bundle'), {
        code: 'INVALID_REVIEW_BUNDLE'
    });
}
