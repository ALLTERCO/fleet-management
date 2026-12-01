import {
    type CallHandler,
    type ExecutionContext,
    Injectable,
    type NestInterceptor
} from '@nestjs/common';
import {Reflector} from '@nestjs/core';

import {RPC_NO_RECORD} from '../utils/rpcCoreController.util';

import type {Observable} from 'rxjs';
import type {RpcInvocation} from './rpcPipeline';

/**
 * Decides whether a method's success is audited, from its `@NoRecord`.
 * Commander still writes every row, so a failure that no interceptor sees
 * (a refused permission, bad params) is audited the same way.
 */
@Injectable()
export class RpcCoreRecordInterceptor implements NestInterceptor {
    public constructor(private readonly reflector: Reflector) {}

    public intercept(
        context: ExecutionContext,
        next: CallHandler
    ): Observable<unknown> {
        const call = context.switchToRpc().getData<RpcInvocation>();
        if (
            this.reflector.get<boolean | undefined>(
                RPC_NO_RECORD,
                context.getHandler()
            )
        ) {
            call.skipSuccessRecord = true;
        }
        return next.handle();
    }
}
