export type RevisionDbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;
