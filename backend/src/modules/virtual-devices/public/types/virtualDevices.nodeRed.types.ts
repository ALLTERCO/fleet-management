/** One RPC call a Node-RED flow asks to run: the method name and its params. */
export interface VirtualDevicesNodeRedCall {
    method: string;
    params: unknown;
}
