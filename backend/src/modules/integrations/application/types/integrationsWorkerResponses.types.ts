export interface PendingPluginCall {
    resolve: (r?: unknown) => unknown;
    reject: (r?: unknown) => unknown;
}
