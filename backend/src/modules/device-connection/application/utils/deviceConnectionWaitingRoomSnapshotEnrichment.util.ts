export function settledValue(result: PromiseSettledResult<unknown>): unknown {
    return result.status === 'fulfilled' ? result.value : undefined;
}
