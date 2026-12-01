// The decorators of a Nest-style RPC controller: a class that is not a
// Component. RpcCoreDiscovery finds the class by its metadata and registers it.
import {applyDecorators, Injectable, SetMetadata} from '@nestjs/common';

import {declareRpcArguments} from '../utils/rpcArguments';

import type {Static, TSchema} from '@sinclair/typebox';
import type {DtoClass} from '../../../types/api/_dtoClass';
import type {RpcPermissionRef} from '../types/rpcCorePermissionRef.types';

/** Metadata key of a controller class's options. */
export const RPC_CONTROLLER = 'fleet:rpc:controller';
/** Metadata key of a controller class's method list. */
export const RPC_METHODS = 'fleet:rpc:methods';
/** Metadata key of a method's params DTO. */
export const RPC_PARAMS = 'fleet:rpc:params';
/** Metadata key of a method's permission reference. */
export const RPC_PERMISSION_REF = 'fleet:rpc:permission-ref';
/** Metadata key of a method's legacy names. */
export const RPC_ALIASES = 'fleet:rpc:aliases';
/** Metadata key of a method whose success is not audited. */
export const RPC_NO_RECORD = 'fleet:rpc:no-record';

/** What a controller declares about its namespace. */
export interface RpcControllerOptions {
    /** The namespace, as registered with Commander (lowercase). */
    name: string;
    /** Whether system.getstatus and getconfig show it to non-admin callers. */
    viewerVisible?: boolean;
    /**
     * The namespace's default config. Given, the namespace keeps the standard
     * config methods (getconfig, setconfig) and stores its config as a
     * Component does; left out, it has neither.
     */
    config?: Readonly<Record<string, unknown>>;
}

/** One decorated method of a controller class. */
export interface RpcMethodEntry {
    key: string;
    name: string;
}

// The method's params type must be exactly the DTO's static type.
type ExactParam<P, T> = [P] extends [T]
    ? [T] extends [P]
        ? unknown
        : never
    : never;

/** The params parameter of an RPC method must be exactly the schema's type. */
export type ExactDtoParam<P, S extends TSchema> = ExactParam<P, Static<S>>;

/** The params parameter of an RPC method must be exactly the DTO class's type. */
export type ExactDtoClassParam<P, C extends DtoClass> = ExactParam<
    P,
    InstanceType<C>
>;

/** Marks a class as an RPC namespace; Nest builds it, discovery registers it. */
export function RpcController(options: RpcControllerOptions): ClassDecorator {
    return applyDecorators(Injectable(), SetMetadata(RPC_CONTROLLER, options));
}

function listMethod(target: object, entry: RpcMethodEntry): void {
    const own: RpcMethodEntry[] =
        Reflect.getOwnMetadata(RPC_METHODS, target.constructor) ?? [];
    Reflect.defineMetadata(RPC_METHODS, [...own, entry], target.constructor);
}

/** Exposes a method under a wire name; its params are validated against the DTO first. */
export function RpcMethod(
    name: string
): (
    target: object,
    key: string | symbol,
    descriptor: PropertyDescriptor
) => void;
export function RpcMethod<S extends TSchema>(
    name: string,
    options: {params: S}
): <M extends (params: never, ...rest: never[]) => unknown>(
    target: object,
    key: string | symbol,
    descriptor: TypedPropertyDescriptor<M> & ExactDtoParam<Parameters<M>[0], S>
) => void;
export function RpcMethod<C extends DtoClass>(
    name: string,
    options: {params: C}
): <M extends (params: never, ...rest: never[]) => unknown>(
    target: object,
    key: string | symbol,
    descriptor: TypedPropertyDescriptor<M> &
        ExactDtoClassParam<Parameters<M>[0], C>
) => void;
export function RpcMethod(
    name: string,
    options?: {params: TSchema | DtoClass}
) {
    return (
        target: object,
        key: string | symbol,
        descriptor: PropertyDescriptor
    ) => {
        listMethod(target, {key: String(key), name});
        if (options)
            SetMetadata(RPC_PARAMS, options.params)(target, key, descriptor);
        declareRpcArguments(target, key, options?.params);
    };
}

/** Who may call the method; without it the namespace's default rule applies. */
export function RequirePermission(ref: RpcPermissionRef) {
    return SetMetadata(RPC_PERMISSION_REF, ref);
}

/** A success of this method writes no row in the call record; a failure always does. */
export function NoRecord() {
    return SetMetadata(RPC_NO_RECORD, true);
}

/** A legacy wire name that also reaches this method; Commander rewrites it and logs its use. */
export function RpcAlias(legacyName: string) {
    return (
        _target: object,
        _key: string | symbol,
        descriptor: PropertyDescriptor
    ) => {
        const own: string[] =
            Reflect.getOwnMetadata(RPC_ALIASES, descriptor.value) ?? [];
        Reflect.defineMetadata(
            RPC_ALIASES,
            [...own, legacyName],
            descriptor.value
        );
    };
}
