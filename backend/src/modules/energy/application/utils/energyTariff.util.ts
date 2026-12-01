// Add with an id overwrites that tariff, so it needs what Update needs.
export function namesExistingTariff(params: unknown): boolean {
    return typeof params === 'object' && params !== null && 'id' in params;
}
