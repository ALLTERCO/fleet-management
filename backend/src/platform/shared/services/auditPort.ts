// Platform's audit hook: platform code writes audit rows through it, and the
// audit module fills it at app start (AuditModule.onModuleInit). Calls made
// before the port is set wait in a pending list and are replayed in order.
import {getLogger} from './logging/logger';

/** The fields platform passes for one RPC audit row. */
export interface PlatformRpcAuditInput {
    username?: string;
    actorUserId?: string;
    method: string;
    params?: unknown;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
}

/** The fields platform passes for one rate-limit rejection row. */
export interface PlatformRateLimitAuditArgs {
    username?: string;
    method: string;
    scope: 'user' | 'organization' | 'http_route';
    ipAddress?: string;
    organizationId?: string | null;
}

/** What the audit module provides to platform. */
export interface AuditPort {
    logRpc(input: PlatformRpcAuditInput): Promise<number | null>;
    logRateLimitExceeded(
        args: PlatformRateLimitAuditArgs
    ): Promise<number | null>;
}

type PendingAuditCall =
    | {kind: 'rpc'; input: PlatformRpcAuditInput}
    | {kind: 'rateLimit'; args: PlatformRateLimitAuditArgs};

// Bounds memory if the port is never set; past it, each drop logs an error.
const MAX_PENDING_AUDIT = 1000;

// The set port and the calls waiting for it.
const hook: {port?: AuditPort; pending: PendingAuditCall[]} = {pending: []};

function send(
    target: AuditPort,
    call: PendingAuditCall
): Promise<number | null> {
    return call.kind === 'rpc'
        ? target.logRpc(call.input)
        : target.logRateLimitExceeded(call.args);
}

function keepPending(call: PendingAuditCall): Promise<number | null> {
    if (hook.pending.length < MAX_PENDING_AUDIT) {
        hook.pending.push(call);
    } else {
        getLogger('audit').error(
            `Audit port not set and ${MAX_PENDING_AUDIT} calls pending; dropped audit call for method ${call.kind === 'rpc' ? call.input.method : call.args.method}`
        );
    }
    return Promise.resolve(null);
}

/** Sets the audit port and replays the calls made before it, in order. */
export function setAuditPort(port: AuditPort): void {
    hook.port = port;
    const replay = hook.pending;
    hook.pending = [];
    for (const call of replay) void send(port, call);
}

/** Writes one RPC audit row. */
export function logRpc(input: PlatformRpcAuditInput): Promise<number | null> {
    const call: PendingAuditCall = {kind: 'rpc', input};
    return hook.port ? send(hook.port, call) : keepPending(call);
}

/** Writes one rate-limit rejection row. */
export function logRateLimitExceeded(
    args: PlatformRateLimitAuditArgs
): Promise<number | null> {
    const call: PendingAuditCall = {kind: 'rateLimit', args};
    return hook.port ? send(hook.port, call) : keepPending(call);
}
