// Builds each Nest-routed RPC method's handler once, through Nest's guards,
// interceptors and pipes, as Nest's GraphQL package runs its resolvers.
import {Injectable, type ParamData} from '@nestjs/common';
import {ExternalContextCreator, type ParamsFactory} from '@nestjs/core';

import Component, {hasLegacyRule} from '../component/Component';
import {RPC_ARGS_METADATA, RpcArg} from '../utils/rpcArguments';

// The same argument types Component.call takes, so the call's parts keep one definition.
type CallArgs = Parameters<Component['call']>;

/** One call as Commander hands it to a Nest-routed handler; the guard reads it. */
export interface RpcInvocation {
    component: Component;
    /** The method's registered name, lowercased. */
    method: string;
    params: unknown;
    sender: CallArgs[0];
    connection: CallArgs[3];
    request: CallArgs[4];
    /** Set by the audit interceptor when the method's success is not audited. */
    skipSuccessRecord?: boolean;
}

export type RpcHandler = (call: RpcInvocation) => Promise<unknown>;

// Guards, pipes and interceptors run; filters stay off so Commander translates errors.
const PIPELINE = {guards: true, interceptors: true, filters: false};

class RpcArgsFactory implements ParamsFactory {
    public exchangeKeyForValue(
        type: number,
        _data: ParamData,
        [call]: readonly RpcInvocation[]
    ): unknown {
        switch (type) {
            case RpcArg.Params:
                return call.params;
            case RpcArg.Sender:
                return call.sender;
            case RpcArg.Connection:
                return call.connection;
            case RpcArg.Request:
                return call.request;
            default:
                return undefined;
        }
    }
}

/** Builds the handlers Commander runs a Nest controller's methods with. */
@Injectable()
export class RpcPipeline {
    readonly #args = new RpcArgsFactory();

    public constructor(private readonly contexts: ExternalContextCreator) {}

    /** Each exposed method's handler by registered name, built once per controller. */
    public handlersFor(controller: Component): ReadonlyMap<string, RpcHandler> {
        const handlers = new Map<string, RpcHandler>();
        // Commander runs the built handlers, never call; an override would be skipped.
        if (
            Reflect.get(controller, 'call') !==
            Reflect.get(Component.prototype, 'call')
        ) {
            throw new Error(
                `${controller.name}: overriding call has no Nest pipeline step yet`
            );
        }
        // The global permission guard applies the default rule only; an override would be skipped.
        if (
            Reflect.get(controller, 'checkPermissions') !==
            Reflect.get(Component.prototype, 'checkPermissions')
        ) {
            throw new Error(
                `${controller.name}: overriding checkPermissions has no Nest pipeline step yet`
            );
        }
        // The default checkParams has no Nest pipeline step; an override would be skipped.
        if (
            Reflect.get(controller, 'checkParams') !==
            Reflect.get(Component.prototype, 'checkParams')
        ) {
            throw new Error(
                `${controller.name}: overriding checkParams has no Nest pipeline step yet`
            );
        }
        for (const method of controller.exposedMethods()) {
            // The default checkParams applies its shape rule to setconfig only.
            if (method.name.toLowerCase() === 'setconfig') {
                throw new Error(
                    `${controller.name}.${method.name}: the default setconfig params rule has no Nest pipeline step yet`
                );
            }
            if (hasLegacyRule(method)) {
                throw new Error(
                    `${controller.name}.${method.name}: @CheckParams and @RequiresOrganization have no Nest pipeline step yet`
                );
            }
            handlers.set(
                method.name,
                this.contexts.create(
                    method.instance ?? controller,
                    method.handler,
                    method.key,
                    RPC_ARGS_METADATA,
                    this.#args,
                    undefined,
                    undefined,
                    PIPELINE,
                    'rpc'
                )
            );
        }
        return handlers;
    }
}
