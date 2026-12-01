export type RpcExecutor = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;
