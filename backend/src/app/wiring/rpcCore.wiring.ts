// Hands rpc-core's ports to Commander, which components built with `new`
// cannot get by injection yet, and gives app the Nest controllers' pipeline.

import {bindRpcPorts} from '../../platform/rpc/services/Commander';
import {RpcCoreDiscovery} from '../../platform/rpc/services/rpcCoreDiscovery.service';
import {RpcPipeline} from '../../platform/rpc/services/rpcPipeline';
import {
    PermissionPolicy,
    RpcAuditSink,
    RpcCallPolicy,
    RpcTransportLimits
} from '../../platform/rpc/types/rpcPorts';

import type {AppLookup} from '../boot/appLookup';

export {Registry} from '../../platform/rpc/services/Registry';

/** Binds the context's rpc ports; call once, before any component registers. */
export function wireRpcCore(app: AppLookup): RpcPipeline {
    bindRpcPorts({
        permissionPolicy: app.get(PermissionPolicy),
        auditSink: app.get(RpcAuditSink),
        callPolicy: app.get(RpcCallPolicy),
        transportLimits: app.get(RpcTransportLimits)
    });
    return app.get(RpcPipeline);
}

/** Registers every @RpcController provider but the `later` namespaces with Commander; call after wireRpcCore. */
export function registerRpcControllers(
    app: AppLookup,
    later: readonly string[] = []
): void {
    app.get(RpcCoreDiscovery).registerAll(later);
}

/** Registers one @RpcController namespace, at the place the boot order wants it. */
export function registerRpcController(app: AppLookup, namespace: string): void {
    app.get(RpcCoreDiscovery).registerNamed(namespace);
}
