import {Injectable} from '@nestjs/common';
import {ModuleRef} from '@nestjs/core';

import {askCrudRule, defaultCrudItemId} from '../component/Component';

import type {Caller} from '../Caller';
import type {
    RpcPermissionEvaluation,
    RpcPermissionQuestion
} from '../types/rpcCoreDiscovery.types';
import type {RpcPermissionRef} from '../types/rpcCorePermissionRef.types';

/** Answers a method's permission reference: one code path for the guard and the method table. */
@Injectable()
export class RpcCorePermissionEvaluator implements RpcPermissionEvaluation {
    public constructor(private readonly modules: ModuleRef) {}

    /** Whether the sender may call; a reference it cannot resolve throws, never allows. */
    public evaluate(
        ref: RpcPermissionRef,
        question: RpcPermissionQuestion
    ): boolean | Promise<boolean> {
        const {sender, params} = question;
        switch (ref.kind) {
            case 'open':
                return true;
            case 'write':
                return sender.canWrite();
            case 'named':
                return sender.hasPermission(ref.permission.toLowerCase());
            case 'crud':
                return askCrudRule(question.policy(), {
                    sender,
                    component: ref.component,
                    action: ref.action,
                    itemId: ref.componentLevel
                        ? undefined
                        : ref.itemIdField
                          ? this.readItemId(params, ref.itemIdField)
                          : defaultCrudItemId(params)
                });
            case 'check':
                return this.ask(ref.owner, ref.check, sender, params);
        }
    }

    // The field is passed on as it is: a coerced id could turn a refusal into the component-level rule.
    private readItemId(
        params: unknown,
        field: string
    ): string | number | undefined {
        if (params === null || params === undefined) return undefined;
        return Reflect.get(Object(params), field) as
            | string
            | number
            | undefined;
    }

    private ask(
        owner: object,
        check: string,
        sender: Caller,
        params: unknown
    ): boolean | Promise<boolean> {
        const provider = this.modules.get(owner as never, {strict: false});
        const answer: unknown = Reflect.get(provider, check);
        if (typeof answer !== 'function') {
            throw new Error(
                `permission check ${check} is not a method of its provider`
            );
        }
        return Reflect.apply(answer, provider, [sender, params]);
    }
}
