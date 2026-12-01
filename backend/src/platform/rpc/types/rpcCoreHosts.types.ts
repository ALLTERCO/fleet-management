// What builds and registers the RPC controller hosts. Apart from the permission types, so the permission evaluator does not reach the controller.
import type {RpcCoreHostController} from '../controllers/rpcCoreHost.controller';
import type {RpcControllerOptions} from '../utils/rpcCoreController.util';

/** Builds the Component Commander registers for one controller. */
export interface RpcHostBuilding {
    create(
        controller: object,
        options: RpcControllerOptions
    ): RpcCoreHostController;
}

/** Finds the RPC controllers of the application and registers them. */
export interface RpcControllerRegistry {
    hosts(): RpcCoreHostController[];
    registerAll(later?: readonly string[]): void;
    registerNamed(namespace: string): void;
}
