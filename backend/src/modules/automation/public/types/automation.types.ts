// Shapes the automation module shares with other modules.

/** One RPC call a Node-RED flow asks to run: the method name and its params. */
export interface NodeRedServiceCall {
    method: string;
    params: unknown;
}
