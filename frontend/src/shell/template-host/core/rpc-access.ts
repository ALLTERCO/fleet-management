// The backend access every curated domain receives. Kept apart from types.ts so
// domains can name it without importing the barrel that imports them.

import type {ListAll} from './pagination';
import type {HostApiNode, RpcCaller} from './rpc-client';

/**
 * Everything a curated domain needs to reach the backend. Domains are pure
 * factories over this, which is what keeps them free of a global singleton.
 */
export type FleetRpcAccess = {
    /** Property-access proxy over the whole generated surface. */
    api: HostApiNode;
    /** `call(namespace, methodPath, params)` — segments are normalized. */
    call: RpcCaller;
    /** `listAll(namespace, methodPath, params, pageSize)`. */
    listAll: ListAll;
    /** `rpc('alert.instance.ack', params)` — one fully-qualified method. */
    rpc<TResult = unknown>(method: string, params?: object): Promise<TResult>;
    /** `rpcListAll('device.list', params)` — one fully-qualified method. */
    rpcListAll<TItem = unknown>(
        method: string,
        params?: object,
        pageSize?: number
    ): Promise<TItem[]>;
};
