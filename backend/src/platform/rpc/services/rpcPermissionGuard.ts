// The one global guard for Nest-routed RPC methods: the method's permission
// rule or reference, or today's default when it declares none.
import {
    type CanActivate,
    type ExecutionContext,
    Injectable
} from '@nestjs/common';
import {Reflector} from '@nestjs/core';

import {
    RPC_PERMISSION_RULE,
    type RpcPermissionRule
} from '../component/Component';
import {PermissionPolicy} from '../types/rpcPorts';
import {RPC_PERMISSION_REF} from '../utils/rpcCoreController.util';
import {RpcCorePermissionEvaluator} from './rpcCorePermissionEvaluator.service';

import type {RpcPermissionRef} from '../types/rpcCorePermissionRef.types';
import type {RpcInvocation} from './rpcPipeline';

/** Throws the component's own permission-denied error, never Nest's ForbiddenException. */
@Injectable()
export class RpcPermissionGuard implements CanActivate {
    public constructor(
        private readonly reflector: Reflector,
        private readonly policy: PermissionPolicy,
        private readonly evaluator: RpcCorePermissionEvaluator
    ) {}

    public async canActivate(context: ExecutionContext): Promise<boolean> {
        const call = context.switchToRpc().getData<RpcInvocation>();
        const rule = this.reflector.get<RpcPermissionRule | undefined>(
            RPC_PERMISSION_RULE,
            context.getHandler()
        );
        const input = {
            component: call.component,
            sender: call.sender,
            params: call.params,
            policy: () => this.policy
        };
        const ref = this.reflector.get<RpcPermissionRef | undefined>(
            RPC_PERMISSION_REF,
            context.getHandler()
        );
        const allowed = rule
            ? await rule(input)
            : ref
              ? await this.evaluator.evaluate(ref, input)
              : await call.component.checkDefaultPermission(input, call.method);
        if (!allowed) throw call.component.permissionDeniedError(call.sender);
        return true;
    }
}
