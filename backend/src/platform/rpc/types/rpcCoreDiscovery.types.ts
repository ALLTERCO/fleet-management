import type {Caller} from '../Caller';
import type {RpcPermissionRef} from './rpcCorePermissionRef.types';
import type {PermissionPolicy} from './rpcPorts';

/** What a permission reference is asked with. */
export interface RpcPermissionQuestion {
    sender: Caller;
    params: unknown;
    policy: () => PermissionPolicy;
}

/** Answers a method's permission reference. */
export interface RpcPermissionEvaluation {
    evaluate(
        ref: RpcPermissionRef,
        question: RpcPermissionQuestion
    ): boolean | Promise<boolean>;
}
