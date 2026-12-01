import {Injectable} from '@nestjs/common';

import Component, {
    type ExposedRpcMethod,
    plainExposure,
    quietIf
} from '../component/Component';
import {RpcCorePermissionEvaluator} from '../services/rpcCorePermissionEvaluator.service';
import {
    RPC_ALIASES,
    RPC_METHODS,
    RPC_NO_RECORD,
    RPC_PARAMS,
    RPC_PERMISSION_REF,
    type RpcControllerOptions,
    type RpcMethodEntry
} from '../utils/rpcCoreController.util';

import type {Caller} from '../Caller';
import type {RpcPermissionRef} from '../types/rpcCorePermissionRef.types';
import type {ParamsSchema} from '../utils/validation';

type Handler = (...args: unknown[]) => unknown;

function isHandler(value: unknown): value is Handler {
    return typeof value === 'function';
}

/**
 * The Component Commander registers for an `@RpcController` class, so
 * everything that reads a registered namespace (method list, describe,
 * permission questions, aggregation) works as it does for a Component.
 */
@Injectable()
export class RpcCoreHostController extends Component<Record<string, unknown>> {
    // getDefaultConfig runs inside the Component constructor, before a field of
    // the host exists; the config being built is handed over here, synchronously.
    private static configBeingBuilt:
        | Readonly<Record<string, unknown>>
        | undefined;

    private readonly exposed: ExposedRpcMethod[] = [];
    private readonly defaultConfig:
        | Readonly<Record<string, unknown>>
        | undefined;

    public constructor(
        public readonly controller: object,
        options: {
            name: string;
            viewerVisible?: boolean;
            config?: Readonly<Record<string, unknown>>;
        },
        private readonly evaluator: RpcCorePermissionEvaluator
    ) {
        super(options.name, RpcCoreHostController.properties(options));
        // The hand-over is for this constructor only; a later call reads the field.
        RpcCoreHostController.configBeingBuilt = undefined;
        this.defaultConfig = options.config;
        this.mount();
    }

    private static properties(options: RpcControllerOptions) {
        RpcCoreHostController.configBeingBuilt = options.config;
        const stored = options.config !== undefined;
        return {
            set_config_methods: stored,
            auto_apply_config: stored,
            viewer_visible: options.viewerVisible ?? false
        };
    }

    /** The methods the controller class declares, for the Nest pipeline. */
    public override exposedMethods(): ExposedRpcMethod[] {
        return this.exposed;
    }

    protected override getDefaultConfig(): Record<string, unknown> {
        return {
            ...(this.defaultConfig ?? RpcCoreHostController.configBeingBuilt)
        };
    }

    // Only a namespace that declares a config stores one.
    protected override async _persistConfig(): Promise<void> {
        if (this.defaultConfig ?? RpcCoreHostController.configBeingBuilt)
            await super._persistConfig();
    }

    private mount(): void {
        const entries: RpcMethodEntry[] =
            Reflect.getMetadata(RPC_METHODS, this.controller.constructor) ?? [];
        for (const {key, name} of entries) {
            const handler: unknown = Reflect.get(this.controller, key);
            if (!isHandler(handler)) {
                throw new Error(`${this.name}.${key} is not a method`);
            }
            const wireName = name.toLowerCase();
            if (this.hasMethod(wireName)) {
                throw new Error(`${this.name}.${wireName} is declared twice`);
            }
            const ref: RpcPermissionRef | undefined = Reflect.getMetadata(
                RPC_PERMISSION_REF,
                handler
            );
            const params: ParamsSchema | undefined = Reflect.getMetadata(
                RPC_PARAMS,
                handler
            );
            this.addMethod(
                wireName,
                (input, sender, ctx, req) =>
                    handler.call(this.controller, input, sender, ctx, req),
                {
                    ...quietIf(
                        Reflect.getMetadata(RPC_NO_RECORD, handler) === true
                    ),
                    paramsDto: params,
                    checkPermissions: ref && this.permissionCheck(ref)
                }
            );
            const aliases: string[] =
                Reflect.getMetadata(RPC_ALIASES, handler) ?? [];
            for (const alias of aliases) {
                this.addAlias(alias, `${this.name}.${wireName}`);
            }
            this.exposed.push(
                plainExposure({
                    name: wireName,
                    key,
                    handler,
                    instance: this.controller
                })
            );
        }
    }

    private permissionCheck(ref: RpcPermissionRef) {
        return (sender: Caller, params?: unknown) =>
            this.evaluator.evaluate(ref, {
                sender,
                params,
                policy: () => this.permissionPolicy
            });
    }
}
