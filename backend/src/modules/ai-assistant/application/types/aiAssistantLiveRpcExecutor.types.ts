export interface RpcErrorEnvelope {
    code: number;
    message: string;
    data?: {fieldErrors?: unknown; details?: unknown};
}

export interface Captured {
    result?: unknown;
    error?: RpcErrorEnvelope;
}
