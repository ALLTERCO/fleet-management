export interface OperationReconciliationReadEnvelope {
    method: string;
    result: unknown;
    truncated: boolean;
}

export type OperationReconciliationRead = (request: {
    method: string;
    params: Record<string, unknown>;
}) => Promise<OperationReconciliationReadEnvelope>;
