import {isDeepStrictEqual} from 'node:util';

import {SetMetadata} from '@nestjs/common';

import {
    mapLegacyComponentName,
    methodToCrudOperation
} from '../../../types/api/permissions';
import {configRc, DEV_MODE} from '../../config/index';
import * as components from '../../config/services/configComponentConfigStore.service';
import {
    type CategoryLogger,
    getLogger
} from '../../shared/services/logging/logger';
import {
    notifyComponentEvent,
    notifyComponentStatus
} from '../../shared/utils/componentHooks';
import RpcError from '../types/RpcError';
import {declareRpcArguments} from '../utils/rpcArguments';
import {settleRpcCall} from '../utils/rpcResult';
import {validateOrThrow} from '../utils/validateOrThrow';

import type {TSchema} from '@sinclair/typebox';
import type {DtoClass} from '../../../types/api/_dtoClass';
import type {
    ComponentName,
    CrudOperation
} from '../../../types/api/permissions';
import type {ConnectionContext} from '../../web/services/ws/webConnectionContext.service';
import type {Caller} from '../Caller';
import type {RequestContext} from '../services/RequestContext';
import type {PermissionPolicy, RateLimitPool} from '../types/rpcPorts';
import type {
    ExactDtoClassParam,
    ExactDtoParam
} from '../utils/rpcCoreController.util';
import type {ParamsSchema} from '../utils/validation';
import type {
    ComponentEventAttr,
    ComponentEventDescriptor
} from './componentEventTypes';

export type {ComponentEventAttr, ComponentEventDescriptor};

interface ComponentProperties {
    auto_apply_config?: boolean;
    set_config_methods?: boolean;
    config_base?: Record<string, any>;
    /**
     * When true, this component's aggregated `getStatus` / `getConfig`
     * values are exposed to non-admin callers via `system.getstatus` /
     * `system.getconfig`. Default false — opt-in, so a newly added
     * component doesn't automatically start leaking its internal state
     * to viewers. UI-facing components (mdns, grafana, dashboards, etc.)
     * pass `{viewerVisible: true}` from their constructor.
     */
    viewer_visible?: boolean;
    /**
     * Doc-grounded list of `NotifyEvent`s this component can emit.
     * Source of truth for events Shelly's `Webhook.ListAllSupported`
     * leaves out (notification-only) — same pattern Matter cluster XML
     * and openHAB thing-type XML use. The runtime device catalog is
     * consulted as a fallback / discovery signal, not the truth.
     */
    events?: ReadonlyArray<ComponentEventDescriptor>;
}

// Recursively freezes events + each descriptor + each attr so a buggy
// plugin or test can't mutate the schema at runtime.
function deepFreezeEvents(
    events: ReadonlyArray<ComponentEventDescriptor>
): ReadonlyArray<ComponentEventDescriptor> {
    for (const ev of events) {
        if (ev.attrs) {
            for (const attr of ev.attrs) Object.freeze(attr);
            Object.freeze(ev.attrs);
        }
        Object.freeze(ev);
    }
    return Object.freeze(events);
}

/** What a permission rule is asked with; only rules that ask the policy read it. */
export interface RpcPermissionInput {
    component: Component;
    sender: Caller;
    params: unknown;
    policy: () => PermissionPolicy;
}

/** A method's permission rule; the legacy call path and the Nest guard both ask it. */
export type RpcPermissionRule = (
    input: RpcPermissionInput
) => boolean | Promise<boolean>;

/** Metadata key of a decorated method's rule, read by the Nest guard. */
export const RPC_PERMISSION_RULE = 'fleet:rpc:permission';

/** An @Expose method, as the Nest pipeline builds its handler. */
export interface ExposedRpcMethod {
    name: string;
    key: string;
    handler: (...args: unknown[]) => unknown;
    checkParams: boolean;
    requiresOrganization: boolean;
    /** The object that owns the handler, when it is not the component itself. */
    instance?: object;
}

function isRpcHandler(
    value: unknown
): value is (...args: unknown[]) => unknown {
    return typeof value === 'function';
}

// A permission check runs with its component as `this`, so a check that needs
// the permission policy reads the one bound to that component.
type DecoratedPermissionCheck = (
    this: Component,
    sender: Caller,
    params?: unknown
) => boolean | Promise<boolean>;

type DecoratedRpcMethod = {
    name?: string;
    checkParams?: (params?: unknown) => boolean;
    checkPermissions?: DecoratedPermissionCheck;
    noAudit?: boolean;
    /** @RequiresOrganization — framework asserts sender has org context. */
    requiresOrganization?: boolean;
    /** @RateLimit('<pool>') declares the bucket; replaces the CSV. */
    rateLimitPool?: RateLimitPool;
    /** @AcceptsScopedToken('<purpose>') — Bearer scoped token consumes here. */
    acceptsScopedToken?: string;
    /** @Expose(name, {params}) — validated before the handler runs. */
    paramsDto?: ParamsSchema;
    aliases?: string[];
};

type RpcMetadata = Record<PropertyKey, DecoratedRpcMethod>;

export interface MethodTransportLimits {
    method: string;
    rateLimitPool?: RateLimitPool;
    scopedTokenPurpose?: string;
}

// Legacy decorators have no Symbol.metadata; each class gets a table whose prototype is its parent's, as TC39 metadata did.
const RPC_METADATA_KEY = Symbol('fleet:rpcMetadata');

function readRpcMetadata(ctor: object | null): RpcMetadata | undefined {
    if (!ctor) return undefined;
    return Reflect.getMetadata(RPC_METADATA_KEY, ctor) as
        | RpcMetadata
        | undefined;
}

function rpcMethodInfo(
    target: object,
    key: string | symbol
): DecoratedRpcMethod {
    const ctor = typeof target === 'function' ? target : target.constructor;
    let table = Reflect.getOwnMetadata(RPC_METADATA_KEY, ctor) as
        | RpcMetadata
        | undefined;
    if (!table) {
        table = Object.create(
            readRpcMetadata(Object.getPrototypeOf(ctor)) ?? null
        ) as RpcMetadata;
        Reflect.defineMetadata(RPC_METADATA_KEY, table, ctor);
    }
    table[key] ??= {};
    return table[key];
}

const DEFAULT_PROPERTIES = Object.freeze({
    auto_apply_config: true,
    set_config_methods: true,
    config_base: Object.freeze({}),
    viewer_visible: false
} as const);

function configuredDefaultConfig<T extends Record<string, any>>(
    name: string
): T | undefined {
    const configured =
        configRc.components[name as keyof typeof configRc.components];
    if (!isRecord(configured)) return undefined;
    return configured as T;
}

function isRecord(value: unknown): value is Record<string, any> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Item id for a guard that declares no extractor: the item's own id or a
// device's shellyID. A null field is "no item", so the component-level rule
// applies; never invent an id from an unrelated field such as groupId.
export function defaultCrudItemId(
    params: unknown
): string | number | undefined {
    if (!params || typeof params !== 'object') return undefined;
    const p = params as Record<string, unknown>;
    const candidate = p.id ?? p.shellyID ?? p.shellyId;
    return candidate === null ||
        (typeof candidate !== 'string' && typeof candidate !== 'number')
        ? undefined
        : candidate;
}

/** Asks the policy the CRUD question of a permission reference. */
export function askCrudRule(
    policy: PermissionPolicy,
    request: {
        sender: Caller;
        component: ComponentName;
        action: CrudOperation;
        itemId: string | number | undefined;
    }
): Promise<boolean> {
    return policy.canPerformCrudOperation({
        sender: request.sender,
        component: request.component,
        operation: request.action,
        itemId: request.itemId
    });
}

/** Method options of a Nest controller method: `quiet` leaves its success out of the log. */
export function quietIf(quiet: boolean): {noAudit: boolean} {
    return {noAudit: quiet};
}

/** The exposed-method record of a Nest controller method, which has no legacy param or scope rule. */
export function plainExposure(
    method: Omit<ExposedRpcMethod, 'checkParams' | 'requiresOrganization'>
): ExposedRpcMethod {
    return {...method, checkParams: false, requiresOrganization: false};
}

/** Whether a legacy rule that has no Nest pipeline step yet is declared on the method. */
export function hasLegacyRule(method: ExposedRpcMethod): boolean {
    return method.checkParams || method.requiresOrganization;
}

export default abstract class Component<
    T extends Record<string, any> = Record<string, any>
> {
    readonly name: string;
    protected methods: Map<
        string,
        {
            exec: (
                params: any,
                sender: Caller,
                ctx?: ConnectionContext,
                req?: RequestContext
            ) => any;
            checkParams: (params: any) => boolean;
            checkPermissions: (
                sender: Caller,
                params?: any
            ) => boolean | Promise<boolean>;
            paramsDto?: ParamsSchema;
            /**
             * When true, Commander skips audit-log emission for this
             * method. Set via `@Component.NoAudit` decorator or
             * per-method option on `addMethod`. Used for high-volume
             * reads (getstatus/getconfig/listmethods/list-surfaces)
             * whose audit value is below the log-volume cost.
             */
            noAudit: boolean;
            // Set on the param-less default getstatus/getconfig only. A device
            // RPC getstatus (@Expose('GetStatus')) leaves it unset, so the
            // System aggregate skips it.
            aggregateSafe?: boolean;
        }
    >;
    protected config: T;
    readonly logger: CategoryLogger;
    readonly viewerVisible: boolean;
    readonly events: ReadonlyArray<ComponentEventDescriptor>;
    private declaredPermissionPolicy: PermissionPolicy | undefined;
    private readonly declaredTransportLimits: MethodTransportLimits[] = [];

    constructor(name: string, properties?: ComponentProperties) {
        this.name = name;
        name = name.toLowerCase();
        this.methods = new Map();
        this.logger = getLogger(`Component ${name}`);
        const props = Object.assign({}, DEFAULT_PROPERTIES, properties);
        this.viewerVisible = props.viewer_visible;
        this.events = deepFreezeEvents(properties?.events ?? []);
        const defaultConfig =
            configuredDefaultConfig<T>(name) ?? this.getDefaultConfig();
        const loadedConfig = components.getConfigSync(name, defaultConfig);
        // getConfigSync returns the default object itself when no file is
        // stored; a stored file is kept as a snapshot so the build-time apply
        // can tell that nothing changed and leave the file alone.
        this.storedSnapshot =
            loadedConfig === defaultConfig
                ? undefined
                : structuredClone(loadedConfig);
        this.config = Object.assign({}, props.config_base, loadedConfig);
        this.logger.debug(
            'CONFIG:[%s]',
            JSON.stringify(this.config, (key, value) => {
                if (
                    /secret|password|token|key/i.test(key) &&
                    typeof value === 'string'
                )
                    return '***';
                return value;
            })
        );

        this.addDefaultMethods(props.set_config_methods);

        if (props.auto_apply_config) {
            this.setConfig(this.config, true);
        }

        const metadata = readRpcMetadata(this.constructor);
        if (metadata) {
            this.registerDecoratorMethods(metadata);
        }

        if (DEV_MODE) {
            this.addDebugMethods();
        }

        this.configureMethods();
    }

    /**
     * Subclass hook, called once at the end of the base constructor (after the
     * default, decorator and debug methods are registered): drop default
     * methods, add imperative methods or aliases. Keeps a subclass constructor
     * at `super(...)` only. Runs before the subclass's own field initializers,
     * so it may only use module-level values and `this` methods.
     */
    protected configureMethods(): void {}

    /** The rate-limit pools and scoped-token purposes its methods declare. */
    transportLimits(): ReadonlyArray<MethodTransportLimits> {
        return this.declaredTransportLimits;
    }

    /** Its @Expose methods, for the Nest pipeline to build handlers from. */
    exposedMethods(): ExposedRpcMethod[] {
        const metadata = readRpcMetadata(this.constructor);
        const exposed: ExposedRpcMethod[] = [];
        for (const key in metadata) {
            if (key.startsWith('_')) continue;
            const info = metadata[key];
            const handler = (this as Record<string, unknown>)[key];
            if (!info.name || !isRpcHandler(handler)) continue;
            exposed.push({
                name: info.name,
                key,
                handler,
                checkParams: info.checkParams !== undefined,
                requiresOrganization: info.requiresOrganization === true
            });
        }
        return exposed;
    }

    /** Commander binds the policy when it registers the component. */
    bindPermissionPolicy(policy: PermissionPolicy): void {
        this.declaredPermissionPolicy = policy;
    }

    /** The policy this component's permission checks ask. */
    protected get permissionPolicy(): PermissionPolicy {
        if (!this.declaredPermissionPolicy) {
            throw new Error(
                `component ${this.name} has no permission policy; register it with Commander`
            );
        }
        return this.declaredPermissionPolicy;
    }

    private registerDecoratorMethods(metadata: RpcMetadata) {
        for (const key in metadata) {
            if (key.startsWith('_')) continue;
            const methodInfo = metadata[key];
            const handler = (this as Record<string, unknown>)[key];
            if (methodInfo.name && typeof handler === 'function') {
                const check = methodInfo.checkPermissions;
                this.addMethod(
                    methodInfo.name,
                    (params, sender, ctx, req) => {
                        if (methodInfo.requiresOrganization) {
                            this.permissionPolicy.requireOrganizationId(
                                sender,
                                params as {organizationId?: string} | undefined
                            );
                        }
                        return handler.call(this, params, sender, ctx, req);
                    },
                    {
                        ...methodInfo,
                        checkPermissions:
                            check &&
                            ((sender, params) =>
                                check.call(this, sender, params))
                    }
                );
                if (methodInfo.rateLimitPool || methodInfo.acceptsScopedToken) {
                    this.declaredTransportLimits.push({
                        // Fully qualified, as the transports see it.
                        method: `${this.name}.${methodInfo.name}`.toLowerCase(),
                        rateLimitPool: methodInfo.rateLimitPool,
                        scopedTokenPurpose: methodInfo.acceptsScopedToken
                    });
                }
            }
        }
    }

    protected addDefaultMethods(configMethods: boolean) {
        // Default introspection methods are skipped from audit: they
        // fire on every dashboard mount and carry no forensic value that
        // the per-component surface methods don't already cover.
        this.addMethod('ListMethods', () => this.listMethods(), {
            noAudit: true
        });
        if (!configMethods) return;
        // Trusted callers bypass; viewer_visible exposes getconfig at admin.
        const viewerVisible = this.viewerVisible;
        this.addMethod('getstatus', (params) => this.getStatus(params), {
            noAudit: true,
            aggregateSafe: true
        });
        this.addMethod('getconfig', (params) => this.getConfig(params), {
            noAudit: true,
            aggregateSafe: true,
            checkPermissions: (sender) =>
                sender.isTrusted() ||
                (viewerVisible
                    ? this.permissionPolicy.hasTenantAdminAuthorityFor(sender, {
                          component: this.getComponentName(),
                          operation: 'read'
                      })
                    : this.permissionPolicy.canUsePlatformAdmin(sender))
        });
        this.addMethod<{config: any}>(
            'setconfig',
            (params) => this.setConfig(params.config),
            {
                checkPermissions: (sender) =>
                    sender.isTrusted() ||
                    this.permissionPolicy.canUsePlatformAdmin(sender)
            }
        );
        this.configureDefaultReadMethods();
    }

    protected configureDefaultReadMethods(): void {}

    protected replaceDefaultReadMethods(input: {
        getStatus: (params: any, sender: Caller) => any;
        getConfig: (params: any, sender: Caller) => any;
    }): void {
        const status = this.methods.get('getstatus');
        if (status) {
            this.methods.set('getstatus', {
                ...status,
                exec: (params, sender) => input.getStatus(params, sender)
            });
        }
        const config = this.methods.get('getconfig');
        if (config) {
            this.methods.set('getconfig', {
                ...config,
                exec: (params, sender) => input.getConfig(params, sender)
            });
        }
    }

    protected addDebugMethods() {
        this.addMethod('readconfig', () => {
            return this.config;
        });
        this.addMethod<{
            config?: any;
            init?: boolean;
        }>('writeconfig', (params) => {
            const newConfig = params?.config;
            const init = typeof params?.init === 'boolean' ? params.init : true;
            if (newConfig && typeof newConfig === 'object') {
                this.setConfig(newConfig, init);
            }
        });
        this.addMethod<{init?: boolean}>('resetconfig', (params) => {
            const init = typeof params?.init === 'boolean' ? params.init : true;
            this.setConfig(this.getDefaultConfig(), init);
        });
    }

    /**
     * Whether the given submethod is opted out of the RPC audit log.
     * Returns false for unknown methods (so Commander logs them as
     * attempted-but-unknown method errors).
     */
    shouldAuditMethod(method: string): boolean {
        const bundle = this.methods.get(method);
        if (!bundle) return true;
        return !bundle.noAudit;
    }

    async call(
        sender: Caller,
        method: string,
        params?: any,
        ctx?: ConnectionContext,
        req?: RequestContext
    ) {
        const bundle = this.methods.get(method);

        if (!bundle) {
            throw RpcError.MethodNotFound();
        }

        const {exec, checkParams, checkPermissions, paramsDto} = bundle;

        if (!(await checkPermissions(sender, params))) {
            throw this.permissionDeniedError(sender);
        }

        if (!checkParams(params)) {
            throw RpcError.InvalidParams();
        }

        const input = paramsDto ? validateOrThrow(params, paramsDto) : params;

        // Extra args harmless to shorter handler signatures.
        return settleRpcCall(() => exec.apply(this, [input, sender, ctx, req]));
    }

    /** The error for a failed permission gate; a component may say why. */
    permissionDeniedError(sender: Caller): RpcError {
        return RpcError.PermissionDenied(sender.isAuthenticated());
    }

    hasMethod(method: string): boolean {
        return this.methods.has(method.toLowerCase());
    }

    /** Answers whether the sender passes this method's permission gate. */
    async isCallPermitted(
        sender: Caller,
        method: string,
        params?: unknown
    ): Promise<boolean> {
        const bundle = this.methods.get(method.toLowerCase());
        if (!bundle) return false;
        return bundle.checkPermissions(sender, params);
    }

    protected addMethod<Params>(
        method: string,
        exec: (
            params: Params,
            sender: Caller,
            ctx?: ConnectionContext,
            req?: RequestContext
        ) => any,
        options?: {
            checkParams?: (params: any) => boolean;
            checkPermissions?: (
                sender: Caller,
                params?: Params
            ) => boolean | Promise<boolean>;
            noAudit?: boolean;
            aggregateSafe?: boolean;
            paramsDto?: ParamsSchema;
        }
    ) {
        const checkParams =
            options?.checkParams ||
            ((params: any) => this.checkParams(method, params));
        const checkPermissions =
            options?.checkPermissions ||
            ((sender: Caller, params?: any) =>
                this.checkPermissions(sender, method, params));
        const noAudit = options?.noAudit ?? false;
        this.methods.set(method.toLowerCase(), {
            exec,
            checkParams,
            checkPermissions,
            noAudit,
            aggregateSafe: options?.aggregateSafe,
            paramsDto: options?.paramsDto
        });
    }

    // True when getstatus/getconfig is the param-less default, not a device RPC.
    hasAggregateSafeRead(kind: 'getstatus' | 'getconfig'): boolean {
        return this.methods.get(kind)?.aggregateSafe === true;
    }

    /**
     * Method names that indicate write operations.
     * Viewers are blocked from these by default.
     */
    private static readonly WRITE_METHODS = new Set([
        'create',
        'add',
        'update',
        'delete',
        'remove',
        'set',
        'call',
        'send',
        'execute',
        'trigger',
        'rename',
        'enable',
        'disable',
        'accept',
        'reject',
        'upload',
        'purge',
        'start',
        'stop'
    ]);

    /**
     * Check if a method name indicates a write operation
     */
    protected static isWriteMethod(method: string): boolean {
        const methodLower = method.toLowerCase();
        for (const writeMethod of Component.WRITE_METHODS) {
            if (
                methodLower.startsWith(writeMethod) ||
                methodLower.endsWith(writeMethod)
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * Get the component name for CRUD permission checks.
     * Can be overridden by subclasses for custom mapping.
     */
    protected getComponentName(): ComponentName | null {
        return mapLegacyComponentName(this.name);
    }

    /**
     * Extract item ID from params for scoped permission checks.
     * Can be overridden by subclasses for custom extraction.
     */
    protected extractItemId(params?: any): string | number | undefined {
        if (!params) return undefined;
        return (
            params.id ?? params.shellyID ?? params.shellyId ?? params.groupId
        );
    }

    /**
     * Check permissions using the new CRUD model.
     * Falls back to legacy permission checks if CRUD mapping isn't available.
     */
    protected async checkPermissions(
        sender: Caller,
        method: string,
        params?: any
    ): Promise<boolean> {
        return this.checkDefaultPermission(
            {
                component: this,
                sender,
                params,
                policy: () => this.permissionPolicy
            },
            method
        );
    }

    /** Today's rule for a method that declares none; the Nest guard asks it too. */
    async checkDefaultPermission(
        input: RpcPermissionInput,
        method: string
    ): Promise<boolean> {
        const {sender, params} = input;
        const componentName = this.getComponentName();
        const operation = methodToCrudOperation(method);

        if (componentName && operation) {
            return input.policy().canPerformCrudOperation({
                sender,
                component: componentName,
                operation,
                itemId: this.extractItemId(params)
            });
        }

        // Fall back to legacy permission check
        const hasSpecificPermission = sender.hasPermission(
            `${this.name}.${method}`
        );

        // For write operations, also require canWrite()
        if (Component.isWriteMethod(method)) {
            return hasSpecificPermission && sender.canWrite();
        }

        return hasSpecificPermission;
    }

    public checkParams(method: string, params?: any): boolean {
        // `setconfig` is shared across components and has no per-method
        // schema — guard it here; everything else validates in-handler.
        if (method === 'setconfig' && this.methods.has('setconfig')) {
            return (
                typeof params === 'object' &&
                typeof params.config === 'object' &&
                Object.keys(params.config).length > 0
            );
        }
        return true;
    }

    public listMethods() {
        return Array.from(this.methods.keys());
    }

    // Access a component's Describe output without going through Commander
    // (avoids per-component audit rows in System.Describe aggregation).
    public async tryGetDescribe(sender: Caller): Promise<unknown | undefined> {
        const method = this.methods.get('describe');
        if (!method) return undefined;
        if (!(await method.checkPermissions(sender))) return undefined;
        try {
            return await method.exec({}, sender);
        } catch (err: unknown) {
            // Surface broken describes — silent swallow hid them.
            this.logger.warn(
                'describe() failed for component %s: %s',
                this.name,
                err instanceof Error ? err.message : String(err)
            );
            return undefined;
        }
    }

    // allow to be overridden
    protected checkConfigKey(_key: string, _value: any) {
        return false;
    }

    // allow to be overridden
    protected applyConfigKey(
        key: string,
        value: any,
        _config: Partial<T>,
        _init?: boolean
    ): void | Promise<void> {
        (this.config as Record<string, any>)[key] = value;
    }

    protected configChanged() {
        // empty
    }

    protected abstract getDefaultConfig(): T;

    protected emitEvent(event: string) {
        notifyComponentEvent(this.name, event);
    }

    protected emitStatus(patch: object, shellyID: string) {
        notifyComponentStatus({[this.name]: patch}, shellyID);
    }

    // allow to be overridden
    getStatus(_params?: any): Record<string, any> {
        return {};
    }

    /**
     * Run a default read method (`getstatus` / `getconfig`) under that method's
     * own permission gate. Returns `undefined` when the sender may not call it,
     * so aggregators omit the component instead of leaking its state.
     */
    async getAggregatedView(
        sender: Caller,
        kind: 'getstatus' | 'getconfig'
    ): Promise<Record<string, any> | undefined> {
        const method = this.methods.get(kind);
        if (!method) {
            return kind === 'getstatus' ? this.getStatus() : this.getConfig();
        }
        if (!(await method.checkPermissions(sender))) return undefined;
        const response = await method.exec(undefined, sender);
        return response ?? {};
    }

    getConfig(_params?: any): Partial<T> {
        return Object.assign({}, this.config);
    }

    getFullConfig() {
        return Object.assign({}, this.config);
    }

    private storedSnapshot: Partial<T> | undefined;

    protected async _persistConfig() {
        return await components.saveConfig(this.name, this.config);
    }

    async setConfig(config: Partial<T>, init = false) {
        for (const key in config) {
            if (this.checkConfigKey(key, config[key])) {
                await this.applyConfigKey(key, config[key], config, init);
            }
        }
        // At build time (init) an existing config file that equals the applied
        // config is not rewritten; the first boot still creates the file.
        const unchangedAtInit =
            init &&
            this.storedSnapshot !== undefined &&
            isDeepStrictEqual(this.storedSnapshot, this.config);
        if (!unchangedAtInit) {
            await this._persistConfig();
        }
        this.configChanged();
        // fire config changed event
        this.emitEvent('config_changed');
    }

    // ========================================================================
    // Decorators
    // ========================================================================

    // Decorator data per method name, for tests and tools that inspect a class.
    static decoratedMethods(cls: object): Readonly<RpcMetadata> | undefined {
        return readRpcMetadata(cls);
    }

    static Expose(
        name?: string
    ): (
        target: object,
        key: string | symbol,
        _descriptor: PropertyDescriptor
    ) => void;
    static Expose<S extends TSchema>(
        name: string,
        options: {params: S}
    ): <M extends (params: never, ...rest: never[]) => unknown>(
        target: object,
        key: string | symbol,
        _descriptor: TypedPropertyDescriptor<M> &
            ExactDtoParam<Parameters<M>[0], S>
    ) => void;
    static Expose<C extends DtoClass>(
        name: string,
        options: {params: C}
    ): <M extends (params: never, ...rest: never[]) => unknown>(
        target: object,
        key: string | symbol,
        _descriptor: TypedPropertyDescriptor<M> &
            ExactDtoClassParam<Parameters<M>[0], C>
    ) => void;
    static Expose(name?: string, options?: {params: TSchema | DtoClass}) {
        return (
            target: object,
            key: string | symbol,
            _descriptor: PropertyDescriptor
        ) => {
            const methodName = (name || String(key)).toLowerCase();
            const info = rpcMethodInfo(target, key);
            info.name = methodName;
            if (options) {
                info.paramsDto = options.params;
            }
            declareRpcArguments(target, key, options?.params);
        };
    }

    // One rule per method: the legacy closure asks the component's bound
    // policy, the Nest guard reads the same rule from the method's metadata.
    private static declarePermission(
        target: object,
        key: string | symbol,
        descriptor: PropertyDescriptor,
        rule: RpcPermissionRule
    ): void {
        rpcMethodInfo(target, key).checkPermissions = function (
            this: Component,
            sender: Caller,
            params?: unknown
        ) {
            return rule({
                component: this,
                sender,
                params,
                policy: () => this.permissionPolicy
            });
        };
        SetMetadata(RPC_PERMISSION_RULE, rule)(target, key, descriptor);
    }

    static CheckParams(predicate: (params: any) => boolean) {
        return (
            target: object,
            key: string | symbol,
            _descriptor: PropertyDescriptor
        ) => {
            const info = rpcMethodInfo(target, key);
            info.checkParams = predicate;
        };
    }

    static CheckPermissions(
        predicate: (sender: Caller, params: any) => boolean | Promise<boolean>
    ) {
        return (
            target: object,
            key: string | symbol,
            descriptor: PropertyDescriptor
        ) => {
            Component.declarePermission(
                target,
                key,
                descriptor,
                ({component, sender, params}) =>
                    predicate.call(component, sender, params)
            );
        };
    }

    /**
     * Bypass permission checks but still enforce write restrictions for viewers.
     * Use @Component.ReadOnly for read operations that should be accessible to viewers.
     */
    static NoPermissions(
        target: object,
        key: string | symbol,
        descriptor: PropertyDescriptor
    ) {
        const methodName = String(key);
        Component.declarePermission(target, key, descriptor, ({sender}) => {
            // If it's a write operation, still require canWrite()
            if (Component.isWriteMethod(methodName)) {
                return sender.canWrite();
            }
            return true;
        });
    }

    static RequiredPermission(permission: string) {
        return (
            target: object,
            key: string | symbol,
            descriptor: PropertyDescriptor
        ) => {
            Component.declarePermission(target, key, descriptor, ({sender}) =>
                sender.hasPermission(permission.toLowerCase())
            );
        };
    }

    /**
     * Decorator to mark a method as a write operation.
     * Only users with write permissions (admins) can execute this method.
     * Viewers will receive a 403 Forbidden error.
     */
    static WriteOperation(
        target: object,
        key: string | symbol,
        descriptor: PropertyDescriptor
    ) {
        Component.declarePermission(target, key, descriptor, ({sender}) =>
            sender.canWrite()
        );
    }

    /**
     * Decorator to mark a method as read-only (viewers can access).
     * Both admins and viewers can execute this method.
     */
    static ReadOnly(
        target: object,
        key: string | symbol,
        descriptor: PropertyDescriptor
    ) {
        Component.declarePermission(target, key, descriptor, () => true);
    }

    /**
     * Decorator declaring a deprecated RPC method name that should route
     * to this handler. Registered at component-registration time — the
     * Commander rewrites `oldname` → `component.newname` before dispatch
     * and emits a deprecation warning in the application log. Each
     * invocation is captured in the audit trail with the original method
     * name (suffixed with the rewrite target) for forensic queries.
     *
     * Example — allow mobile clients still on the pre-Phase-7 namespace
     * to reach the new method:
     *
     *   @Component.Expose('Subscribe')
     *   @Component.Alias('fleetmanager.subscribetonotifications')
     *   async subscribe(...) { ... }
     *
     * Multiple aliases can be stacked on one method. Remove the decorator
     * once every known caller has migrated.
     */
    static Alias(oldMethodName: string) {
        return (
            target: object,
            key: string | symbol,
            _descriptor: PropertyDescriptor
        ) => {
            const info = rpcMethodInfo(target, key);
            info.aliases ??= [];
            info.aliases.push(oldMethodName.toLowerCase());
        };
    }

    /**
     * Imperative alias registration for default methods that don't go
     * through `@Component.Expose` (e.g., the auto-generated `getstatus` /
     * `getconfig` / `listmethods` registered by `addDefaultMethods`).
     * Components declare these in their constructor; Commander reads
     * them alongside decorator-declared aliases at registration time.
     */
    private readonly imperativeAliases = new Map<string, string>();
    protected addAlias(oldMethod: string, newMethod: string) {
        this.imperativeAliases.set(
            oldMethod.toLowerCase(),
            newMethod.toLowerCase()
        );
    }

    /**
     * Return the `oldMethodName → newMethodName` map this component
     * declares via `@Component.Alias` (decorator) and/or `addAlias`
     * (imperative). Called by Commander at registration time to populate
     * the global alias lookup.
     */
    getMethodAliases(): Map<string, string> {
        const out = new Map<string, string>(this.imperativeAliases);
        const metadata = readRpcMetadata(this.constructor);
        if (!metadata) return out;
        const nsLower = this.name.toLowerCase();
        for (const key in metadata) {
            const info = metadata[key];
            if (!info.name || !info.aliases) continue;
            const target = `${nsLower}.${info.name.toLowerCase()}`;
            for (const alias of info.aliases) {
                out.set(alias, target);
            }
        }
        return out;
    }

    /**
     * Decorator to opt a method out of the SUCCESS half of the RPC audit log.
     *
     * Use on high-volume reads that fire many times per dashboard load
     * (entity.list, device.getstatushistory, fleet.getmetrics, etc.) —
     * where the forensic value is below the audit-log write cost.
     *
     * Failures are ALWAYS audited regardless of this flag. OWASP A09:2021
     * mandates logging all security-relevant failures (authn/authz, errors);
     * the asymmetry — failures-always, success-opt-in — matches the standard.
     * Commander.recordSuccess() checks the flag; Commander.recordFailure()
     * ignores it. Observability counters still fire so rate/error metrics
     * remain visible whether or not the audit row is written.
     *
     * Mutating and security-sensitive methods (energy.query, device.call,
     * anything that returns per-user data from an external system) must
     * NOT use this decorator — their successful-call audit trail is a
     * compliance signal in its own right.
     */
    static NoAudit(
        target: object,
        key: string | symbol,
        _descriptor: PropertyDescriptor
    ) {
        const info = rpcMethodInfo(target, key);
        info.noAudit = true;
    }

    // Assert sender has org context before dispatch. Framework calls
    // requireOrganizationId(sender) — throws Unauthorized if absent.
    // Industry parallel: spring @PreAuthorize, nestjs @UseGuards.
    static RequiresOrganization(
        target: object,
        key: string | symbol,
        _descriptor: PropertyDescriptor
    ) {
        const info = rpcMethodInfo(target, key);
        info.requiresOrganization = true;
    }

    // Declare which rate-limit bucket the method consumes. The decorator is
    // the strongly typed source of truth; the CSV remains the fallback for
    // methods that have not migrated yet.
    static RateLimit(pool: RateLimitPool) {
        return (
            target: object,
            key: string | symbol,
            _descriptor: PropertyDescriptor
        ) => {
            const info = rpcMethodInfo(target, key);
            info.rateLimitPool = pool;
        };
    }

    // Allow a Bearer scoped token with the given purpose to authenticate
    // for this RPC. Single-use; the HTTP middleware consumes the token row
    // and builds a synthetic CommandSender pinned to the token's org.
    static AcceptsScopedToken(purpose: string) {
        return (
            target: object,
            key: string | symbol,
            _descriptor: PropertyDescriptor
        ) => {
            const info = rpcMethodInfo(target, key);
            info.acceptsScopedToken = purpose;
        };
    }

    /**
     * Decorator for CRUD permission checking.
     * Uses the new permission model with component and operation.
     *
     * @param component - The component name (e.g., 'devices', 'groups')
     * @param operation - The CRUD operation (e.g., 'read', 'create', 'execute')
     * @param extractItemId - Optional function to extract item ID from params
     */
    static CrudPermission(
        component: ComponentName,
        operation: CrudOperation,
        extractItemId?: (params: any) => string | number | undefined
    ) {
        return (
            target: object,
            key: string | symbol,
            descriptor: PropertyDescriptor
        ) => {
            Component.declarePermission(
                target,
                key,
                descriptor,
                ({sender, params, policy}) =>
                    policy().canPerformCrudOperation({
                        sender,
                        component,
                        operation,
                        itemId: extractItemId
                            ? extractItemId(params)
                            : defaultCrudItemId(params)
                    })
            );
        };
    }
}
