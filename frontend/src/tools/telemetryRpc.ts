// main.ts wires the socket's RPC sender in, so observability never imports
// the transport it measures.

type TelemetryRpc = (
    dst: string,
    method: string,
    params?: object
) => Promise<any>;

let send: TelemetryRpc | undefined;

export function connectTelemetryRpc(next: TelemetryRpc): void {
    send = next;
}

export function telemetryRpc(
    dst: string,
    method: string,
    params?: object
): Promise<any> {
    return send
        ? send(dst, method, params)
        : Promise.reject(new Error('Telemetry transport is not connected'));
}
