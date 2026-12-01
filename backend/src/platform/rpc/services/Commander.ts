import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import {runAsForegroundDbWork} from '../../database/services/databaseDbWorkPriority.service';
import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../shared/services/boundedMap';
import {getLogger} from '../../shared/services/logging/logger';
import {type LogScope, runInLogScope} from '../../shared/services/logScope';
import {internalCaller} from '../callerFactory';
import {ComponentEvents} from '../component/componentEvents';
import {categoryFor} from '../types/errors';
import RpcError from '../types/RpcError';
import {settleRpcCall} from '../utils/rpcResult';
import {ValidationError} from '../utils/validation';
import {readyCommander} from './ports/commander.slot';
import {RequestContext} from './RequestContext';

import type {ConnectionContext} from '../../web/services/ws/webConnectionContext.service';
import type {Caller} from '../Caller';
import type Component from '../component/Component';
import type {PrincipalType} from '../types';
import type {RpcAutomationSource, RpcPorts} from '../types/rpcPorts';
import type {RpcHandler, RpcInvocation, RpcPipeline} from './rpcPipeline';

interface ResolvedCall {
    /** Canonical (alias-rewritten) method, lowercased. */
    method: string;
    /** Audit label — includes "old (→new)" arrow for legacy aliases. */
    auditMethod: string;
}

// LRU keyed by the raw request input. Avoids `.toLowerCase()` + the alias
// lookup on every RPC for high-traffic methods. Cleared whenever component
// registration mutates the alias surface (see registerComponent /
// unregisterComponent below).
const RESOLVED_METHOD_CACHE_MAX = 512;

function errorMessageOf(error: any): string {
    if (error instanceof RpcError) return error.message;
    return error?.message || String(error);
}

function recordConnectionEvent(
    ctx: ConnectionContext | undefined,
    method: string,
    t0: number
): void {
    if (!ctx) return;
    const ms = t0 ? performance.now() - t0 : undefined;
    ctx.recordEvent({kind: 'rpc', method, ts: Date.now(), ms});
}

interface RpcCaller {
    username: string | undefined;
    userId: string | undefined;
    providerSupport: boolean;
    organizationId: string | undefined;
    senderType: PrincipalType;
    sourceIp: string | undefined;
    // Which scoped credential this arrived on, when it was an agent. Derived
    // from the user rather than threaded through, so every caller gets it.
    agentKeyId: string | undefined;
    // Set while an MCP tool call is running; ties these rows to that call.
    correlationId: string | undefined;
    // Which Node-RED flow and node made the call, when Node-RED made it.
    automationSource: RpcAutomationSource | undefined;
    // False for an exec nested inside another request; only the outer one
    // counts toward the request latency mean.
    outermost: boolean;
}

interface FinishedCall {
    resolved: ResolvedCall;
    t0: number;
    caller: RpcCaller;
    params: any;
    ports: RpcPorts;
}

interface ErrorContext {
    method: string;
    requestId: string;
}

function annotateErrorEnvelope(obj: any, ctx: ErrorContext): any {
    if (!obj) return obj;
    obj.data = {
        ...(obj.data ?? {}),
        type: categoryFor(obj.code),
        operation: ctx.method,
        requestId: ctx.requestId
    };
    return obj;
}

interface DispatchInput {
    sender: Caller;
    resolved: ResolvedCall;
    params: any;
    ctx: ConnectionContext | undefined;
    req: RequestContext;
    ports: RpcPorts;
}

// Cap dispose() so a stuck request can't pin inFlightRpcCount > 0 and
// block shutdown drain forever.
const REQUEST_DISPOSE_TIMEOUT_MS = 5_000;

function declareTransportLimits(component: Component, ports: RpcPorts): void {
    for (const limits of component.transportLimits()) {
        if (limits.rateLimitPool) {
            ports.transportLimits.declareRateLimitPool(
                limits.method,
                limits.rateLimitPool
            );
        }
        if (limits.scopedTokenPurpose) {
            ports.transportLimits.declareScopedTokenPurpose(
                limits.method,
                limits.scopedTokenPurpose
            );
        }
    }
}

/** What Commander offers its takers. */
export interface CommanderContract
    extends Pick<
        Commander,
        | 'bindRpcPorts'
        | 'canCrossOrganizations'
        | 'isProviderSupport'
        | 'logScopeFor'
        | 'drain'
        | 'exec'
        | 'execInternal'
        | 'registerComponent'
        | 'registerController'
        | 'deleteComponent'
        | 'unregisterComponent'
        | 'getComponent'
        | 'getComponents'
        | 'knownMethodName'
        | 'listCommands'
        | 'getConfig'
        | 'getStatus'
    > {}

@Injectable()
export class Commander implements CommanderContract {
    private readonly logger = getLogger('Commander');

    private readonly components: Map<string, Component> = new Map();

    // Handlers of Nest controllers' exposed methods, by namespace then method;
    // every other method runs through Component.call.
    private readonly routedHandlers = new Map<
        string,
        ReadonlyMap<string, RpcHandler>
    >();

    // Temporary bridge: components built with `new` cannot get rpc-core's ports
    // by injection. Bound once by app's rpc-core wiring; read only by exec and
    // registerComponent. Goes when every component is a Nest provider.
    private rpcPorts: RpcPorts | undefined;

    /**
     * Legacy → new method aliases assembled from each component's
     * `@Component.Alias(...)` decorators at registration time. A null-
     * prototype map prevents malicious `method` values like `constructor`
     * or `__proto__` from walking Object.prototype and producing a
     * truthy-but-non-string alias target.
     */
    private readonly methodAliases: Record<string, string> =
        Object.create(null);

    // In-flight RPC counter + drain gate for graceful shutdown.
    private inFlightRpcCount = 0;

    private drainResolve: (() => void) | null = null;

    private shuttingDown = false;

    // Active while a request runs, so an exec it awaits is not a second request.
    private readonly requestScope = new AsyncLocalStorage<{active: boolean}>();

    /** Per-call id for log correlation; emitted in `data.requestId`. */
    private requestSeq = 0;

    private readonly resolvedMethodCache = new BoundedMap<string, ResolvedCall>(
        {
            maxSize: RESOLVED_METHOD_CACHE_MAX
        }
    );

    constructor(
        componentEvents: ComponentEvents,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        componentEvents.setComponentLookup(this.getComponent.bind(this));
        // Register observability module stats
        this.observabilityRecorder.registerModule('commander', {
            stats: () => ({
                registered: this.components.size
            }),
            topology: {
                role: 'transform',
                cluster: 'clients',
                zone: 'command_plane',
                upstreams: ['wsCommands'],
                label: 'Commander',
                description: 'RPC dispatcher to registered components',
                route: '/monitoring/commands'
            }
        });
    }

    /** Binds the ports every call and every registered component uses. */
    bindRpcPorts(ports: RpcPorts): void {
        this.rpcPorts = ports;
    }

    /** Whether the sender may cross organizations; an unbound port denies. */
    canCrossOrganizations(sender: Caller): boolean {
        return (
            this.rpcPorts?.permissionPolicy.canCrossOrganizations(sender) ??
            false
        );
    }

    /** Whether the sender is provider support; an unbound port says no. */
    isProviderSupport(sender: Caller): boolean {
        return this.rpcPorts?.callPolicy.isProviderSupport(sender) ?? false;
    }

    /** The log scope of the sender's lines; an unbound port gives none. */
    logScopeFor(sender: Caller): LogScope | null | undefined {
        return this.rpcPorts?.callPolicy.logScopeFor(sender);
    }

    private requireRpcPorts(): RpcPorts {
        if (!this.rpcPorts) {
            throw new Error(
                'rpc ports are not bound; app wiring binds them at boot'
            );
        }
        return this.rpcPorts;
    }

    async drain(timeoutMs = 5000): Promise<void> {
        this.shuttingDown = true;
        if (this.inFlightRpcCount === 0) return;
        await new Promise<void>((resolve) => {
            this.drainResolve = resolve;
            setTimeout(() => {
                this.drainResolve = null;
                resolve();
            }, timeoutMs);
        });
    }

    private makeRequestId(): string {
        this.requestSeq = (this.requestSeq + 1) >>> 0;
        return `rpc-${Date.now().toString(36)}-${this.requestSeq.toString(36)}`;
    }

    private resolveMethodAlias(requestedMethod: string): ResolvedCall {
        const cached = this.resolvedMethodCache.get(requestedMethod);
        if (cached) return cached;
        const resolved = this.computeResolvedMethod(requestedMethod);
        this.resolvedMethodCache.set(requestedMethod, resolved);
        return resolved;
    }

    private computeResolvedMethod(requestedMethod: string): ResolvedCall {
        const method = requestedMethod.toLowerCase();
        const alias = Object.hasOwn(this.methodAliases, method)
            ? this.methodAliases[method]
            : undefined;
        if (!alias) return {method, auditMethod: method};
        this.logger.warn(
            'Legacy alias used: %s → %s. Migrate external callers.',
            method,
            alias
        );
        return {method: alias, auditMethod: `${method} (→${alias})`};
    }

    /** Split on first `.` (nested names OK) → Component. Throws RpcError. */
    private lookupComponent(method: string): {
        component: Component;
        submethod: string;
        routed: RpcHandler | undefined;
    } {
        const dotIdx = method.indexOf('.');
        if (dotIdx < 0) {
            throw RpcError.InvalidRequest("Method must include '.'");
        }
        const componentName = method.slice(0, dotIdx);
        const submethod = method.slice(dotIdx + 1);
        const component = this.components.get(componentName);
        if (component === undefined) {
            throw RpcError.MethodNotFound();
        }
        return {
            component,
            submethod,
            routed: this.routedHandlers.get(componentName)?.get(submethod)
        };
    }

    private recordSuccess(call: FinishedCall, shouldAudit: boolean): void {
        const {resolved, t0, caller, params, ports} = call;
        if (t0) {
            this.observabilityRecorder.noteRpcCompletion({
                method: resolved.method,
                ms: performance.now() - t0,
                sender: caller.username,
                senderType: caller.senderType,
                organizationId: caller.organizationId,
                request: caller.outermost
            });
        }
        this.observabilityRecorder.incrementCounter('rpc_success');
        if (shouldAudit) {
            ports.auditSink.recordCall({
                username: caller.username,
                actorUserId: caller.userId,
                providerSupport: caller.providerSupport,
                method: resolved.auditMethod,
                params,
                organizationId: caller.organizationId,
                ipAddress: caller.sourceIp,
                agentKeyId: caller.agentKeyId,
                correlationId: caller.correlationId,
                automationSource: caller.automationSource
            });
        }
    }

    // Failures always audit; @NoRecord suppresses only the success path.
    private recordFailure(call: FinishedCall, error: any): void {
        const {resolved, t0, caller, params, ports} = call;
        if (t0) {
            this.observabilityRecorder.noteRpcCompletion({
                method: resolved.method,
                ms: performance.now() - t0,
                sender: caller.username,
                senderType: caller.senderType,
                organizationId: caller.organizationId,
                request: caller.outermost
            });
        }
        this.observabilityRecorder.incrementCounter('rpc_errors');
        const message = errorMessageOf(error);
        this.observabilityRecorder.recordRpcError(resolved.method, message);
        ports.auditSink.recordCall({
            username: caller.username,
            actorUserId: caller.userId,
            providerSupport: caller.providerSupport,
            method: resolved.auditMethod,
            params,
            success: false,
            errorMessage: message,
            organizationId: caller.organizationId,
            ipAddress: caller.sourceIp,
            agentKeyId: caller.agentKeyId,
            correlationId: caller.correlationId,
            automationSource: caller.automationSource
        });
    }

    private translateThrownError(error: any, ctx: ErrorContext): any {
        if (error instanceof RpcError) {
            return annotateErrorEnvelope(error.getErrorObject(), ctx);
        }
        if (error instanceof ValidationError) {
            return annotateErrorEnvelope(
                RpcError.InvalidParams(error.message, [
                    ...error.failures
                ]).getErrorObject(),
                ctx
            );
        }
        // Raw device JSON-RPC error {code, message}.
        if (
            error &&
            typeof error === 'object' &&
            !(error instanceof Error) &&
            typeof error.code === 'number'
        ) {
            return annotateErrorEnvelope(
                RpcError.DeviceFailed(ctx.method, error).getErrorObject(),
                ctx
            );
        }
        this.logger.error('Somehow got non-rpc error', {err: error});
        // Generic message — raw err can leak pg detail (constraints, columns).
        return annotateErrorEnvelope(
            RpcError.Server('Internal error').getErrorObject(),
            ctx
        );
    }

    // A person or client is waiting on an untrusted caller's RPC, so its database
    // work goes ahead of background work; trusted internal calls stay background.
    private dispatchWithDbPriority(
        input: DispatchInput
    ): Promise<{result: any; shouldAudit: boolean}> {
        const dispatch = () => this.dispatchToComponent(input);
        return input.sender.isTrusted()
            ? dispatch()
            : runAsForegroundDbWork(dispatch);
    }

    private async dispatchToComponent(
        input: DispatchInput
    ): Promise<{result: any; shouldAudit: boolean}> {
        // Before lookup, so a denied name is refused even where it is not routed.
        input.ports.callPolicy.assertMayCall(input.sender, {
            method: input.resolved.method,
            params: input.params
        });
        const {component, submethod, routed} = this.lookupComponent(
            input.resolved.method
        );
        const invocation: RpcInvocation = {
            component,
            method: submethod,
            params: input.params,
            sender: input.sender,
            connection: input.ctx,
            request: input.req
        };
        const result = routed
            ? await settleRpcCall(() => routed(invocation))
            : await component.call(
                  input.sender,
                  submethod,
                  input.params,
                  input.ctx,
                  input.req
              );
        // The audit interceptor may have turned the success row off for this call.
        const shouldAudit =
            component.shouldAuditMethod(submethod) &&
            !invocation.skipSuccessRecord;
        return {result, shouldAudit};
    }

    private disposeWithTimeout(req: RequestContext): Promise<void> {
        return new Promise((resolve) => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(() => {
                this.observabilityRecorder.incrementCounter(
                    'request_dispose_timeouts'
                );
                this.logger.warn(
                    'RequestContext dispose timed out after %dms — leaking request resources',
                    REQUEST_DISPOSE_TIMEOUT_MS
                );
                finish();
            }, REQUEST_DISPOSE_TIMEOUT_MS);
            timer.unref?.();
            req.dispose().then(finish, (disposeErr) => {
                this.observabilityRecorder.incrementCounter(
                    'request_dispose_failures'
                );
                this.logger.warn('RequestContext dispose failed', {
                    err: disposeErr
                });
                finish();
            });
        });
    }

    private async finalizeRequest(req: RequestContext): Promise<void> {
        await this.disposeWithTimeout(req);
        this.inFlightRpcCount--;
        if (this.inFlightRpcCount === 0 && this.drainResolve) {
            const r = this.drainResolve;
            this.drainResolve = null;
            r();
        }
    }

    /** Dispatches an RPC. Throws an RPC error object (duck-typed by transports). */
    async exec(
        sender: Caller,
        method: string,
        params?: any,
        ctx?: ConnectionContext
    ): Promise<any> {
        if (this.shuttingDown) {
            // Thrown outside the try/catch below (which converts RpcError
            // via getErrorObject()), so do the conversion inline.
            throw RpcError.Unavailable(
                'server',
                'shutting down — try again later'
            ).getErrorObject();
        }

        const ports = this.requireRpcPorts();
        const resolved = this.resolveMethodAlias(method);
        const caller: RpcCaller = {
            username: sender.getUser()?.username,
            userId: sender.getUserId(),
            providerSupport: ports.callPolicy.isProviderSupport(sender),
            organizationId: sender.getOrganizationId(),
            senderType: sender.getPrincipalType(),
            sourceIp: sender.getSourceIp(),
            agentKeyId: sender.getCredentialId(),
            correlationId: ports.auditSink.currentCorrelationId(),
            automationSource: ports.callPolicy.currentAutomationSource(),
            outermost: !this.requestScope.getStore()?.active
        };
        // Always timed: the request mean is counted at every observability level.
        const t0 = performance.now();
        const scope = {active: true};
        const requestId = this.makeRequestId();
        const req = new RequestContext({
            method: resolved.method,
            requestId,
            sender,
            connection: ctx
        });

        this.inFlightRpcCount++;
        try {
            const {result, shouldAudit} = await this.requestScope.run(
                scope,
                () =>
                    runInLogScope(ports.callPolicy.logScopeFor(sender), () =>
                        this.dispatchWithDbPriority({
                            sender,
                            resolved,
                            params,
                            ctx,
                            req,
                            ports
                        })
                    )
            );
            this.recordSuccess(
                {resolved, t0, caller, params, ports},
                shouldAudit
            );
            recordConnectionEvent(ctx, resolved.method, t0);
            return result;
        } catch (error: any) {
            this.recordFailure({resolved, t0, caller, params, ports}, error);
            recordConnectionEvent(ctx, resolved.method, t0);
            throw this.translateThrownError(error, {method, requestId});
        } finally {
            // Work this request started but did not await is not nested in it.
            scope.active = false;
            await this.finalizeRequest(req);
        }
    }

    async execInternal(method: string, params?: any) {
        return await this.exec(internalCaller(), method, params);
    }

    registerComponent<T extends Component>(
        component: T,
        allowOverride = false
    ) {
        this.register(component, allowOverride, undefined);
    }

    /** Registers a Nest controller; its exposed methods run through the Nest pipeline. */
    registerController(
        controller: Component,
        pipeline: RpcPipeline,
        allowOverride = false
    ) {
        this.register(controller, allowOverride, pipeline);
    }

    private register(
        component: Component,
        allowOverride: boolean,
        pipeline: RpcPipeline | undefined
    ) {
        const ports = this.requireRpcPorts();
        // First, so a refused controller leaves nothing registered or declared.
        const handlers = pipeline?.handlersFor(component);
        // Before the duplicate check, as the declarations were made at construction.
        declareTransportLimits(component, ports);
        const name = component.name.toLowerCase();
        if (this.components.has(name)) {
            if (!allowOverride) return;
            this.logger.warn('Overriding component %s', name);
        }
        component.bindPermissionPolicy(ports.permissionPolicy);
        this.logger.info(
            "Registering component '%s' with methods:[%s]",
            component.name,
            String(component.listMethods())
        );
        this.components.set(name, component);
        if (handlers) this.routedHandlers.set(name, handlers);
        else this.routedHandlers.delete(name);
        this.registerComponentAliases(component);
    }

    private registerComponentAliases(component: Component) {
        let mutated = false;
        for (const [oldName, target] of component.getMethodAliases()) {
            if (Object.hasOwn(this.methodAliases, oldName)) {
                const existing = this.methodAliases[oldName];
                if (existing !== target) {
                    this.logger.warn(
                        'Alias conflict: %s → %s already maps to %s',
                        oldName,
                        target,
                        existing
                    );
                }
                continue;
            }
            this.methodAliases[oldName] = target;
            mutated = true;
            this.logger.debug(
                'Registered legacy alias %s → %s',
                oldName,
                target
            );
        }
        if (mutated) this.resolvedMethodCache.clear();
    }

    deleteComponent(name: string) {
        this.unregisterComponent(name);
    }

    unregisterComponent(name: string) {
        const normalized = name.toLowerCase();
        this.components.delete(normalized);
        this.routedHandlers.delete(normalized);
        let mutated = false;
        for (const [alias, target] of Object.entries(this.methodAliases)) {
            if (target.startsWith(`${normalized}.`)) {
                delete this.methodAliases[alias];
                mutated = true;
            }
        }
        if (mutated) this.resolvedMethodCache.clear();
    }

    getComponent(name: string) {
        return this.components.get(name);
    }

    getComponents() {
        return this.components;
    }

    /** The registered name a caller's method resolves to, or undefined when none exists. */
    knownMethodName(requested: string): string | undefined {
        const {method} = this.resolveMethodAlias(requested);
        const dotIdx = method.indexOf('.');
        if (dotIdx < 0) return undefined;
        const component = this.components.get(method.slice(0, dotIdx));
        return component?.hasMethod(method.slice(dotIdx + 1))
            ? method
            : undefined;
    }

    listCommands() {
        return Array.from(this.components.keys());
    }

    // Routes with the caller's sender so each component's per-method permission
    // gate applies; an omitted component means the sender may not read it.
    async getConfig(name: string, sender: Caller) {
        const component = this.getComponent(name);
        if (component === undefined) {
            return {};
        }
        return component.getAggregatedView(sender, 'getconfig');
    }

    async getStatus(name: string, sender: Caller) {
        const component = this.getComponent(name);
        if (component === undefined) {
            return {};
        }
        return component.getAggregatedView(sender, 'getstatus');
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
/** Binds the ports every call and every registered component uses. */
export function bindRpcPorts(ports: RpcPorts): void {
    readyCommander().bindRpcPorts(ports);
}

/** Whether the sender may cross organizations; an unbound port denies. */
export function canCrossOrganizations(sender: Caller): boolean {
    return readyCommander().canCrossOrganizations(sender);
}

/** Whether the sender is provider support; an unbound port says no. */
export function isProviderSupport(sender: Caller): boolean {
    return readyCommander().isProviderSupport(sender);
}

/** The log scope of the sender's lines; an unbound port gives none. */
export function logScopeFor(sender: Caller): LogScope | null | undefined {
    return readyCommander().logScopeFor(sender);
}

export function drain(timeoutMs = 5000): Promise<void> {
    return readyCommander().drain(timeoutMs);
}

/** Dispatches an RPC. Throws an RPC error object (duck-typed by transports). */
export function exec(
    sender: Caller,
    method: string,
    params?: any,
    ctx?: ConnectionContext
): Promise<any> {
    return readyCommander().exec(sender, method, params, ctx);
}

export function execInternal(method: string, params?: any): Promise<any> {
    return readyCommander().execInternal(method, params);
}

export function registerComponent<T extends Component>(
    component: T,
    allowOverride = false
): void {
    readyCommander().registerComponent(component, allowOverride);
}

/** Registers a Nest controller; its exposed methods run through the Nest pipeline. */
export function registerController(
    controller: Component,
    pipeline: RpcPipeline,
    allowOverride = false
): void {
    readyCommander().registerController(controller, pipeline, allowOverride);
}

export function deleteComponent(name: string): void {
    readyCommander().deleteComponent(name);
}

export function unregisterComponent(name: string): void {
    readyCommander().unregisterComponent(name);
}

export function getComponent(name: string) {
    return readyCommander().getComponent(name);
}

export function getComponents() {
    return readyCommander().getComponents();
}

/** The registered name a caller's method resolves to, or undefined when none exists. */
export function knownMethodName(requested: string): string | undefined {
    return readyCommander().knownMethodName(requested);
}

export function listCommands() {
    return readyCommander().listCommands();
}

export function getConfig(name: string, sender: Caller) {
    return readyCommander().getConfig(name, sender);
}

export function getStatus(name: string, sender: Caller) {
    return readyCommander().getStatus(name, sender);
}
