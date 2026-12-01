export function methodCanCarryBody(method: string): boolean {
    return !['GET', 'HEAD'].includes(method.toUpperCase());
}
