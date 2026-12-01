export interface ShellyMessageIncoming {
    id?: number;
    src: string;
    dst: string;
    method: string;
    result?: any;
    params?: any;
    error?: any;
}

export interface ShellyMessageData {
    jsonrpc: '2.0';
    id: number;
    src: string;
    method: string;
    params?: any;
}

export interface json_rpc_event {
    method: string;
    params: Record<string, any>;
}
