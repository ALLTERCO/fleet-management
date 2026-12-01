import {AsyncLocalStorage} from 'node:async_hooks';

// Who a log line is about. The server sets it where it already knows (the
// caller of an RPC, the device that sent a message); a log call site never
// does, and a line is never classified by parsing its text.
export interface LogScope {
    tenantId?: string;
    deviceId?: string;
}

// The scope belongs to the work that set it. It ends when that work ends, so
// a shared timer or queue that was first started inside it never tags the
// lines it writes for other tenants later. null is a deliberate "no tenant"
// that replaces an outer scope.
interface Frame {
    scope: LogScope | null;
    active: boolean;
    // Set only by writeTenantSafe, so no scope a caller passes can claim it.
    tenantSafe?: true;
}

const storage = new AsyncLocalStorage<Frame>();

export function runInLogScope<T>(
    scope: LogScope | null | undefined,
    fn: () => T
): T {
    if (scope === undefined) return fn();
    const frame: Frame = {scope, active: true};
    let result: T;
    try {
        result = storage.run(frame, fn);
    } catch (error) {
        frame.active = false;
        throw error;
    }
    if (result instanceof Promise) {
        return result.finally(() => {
            frame.active = false;
        }) as T;
    }
    frame.active = false;
    return result;
}

export function currentLogScope(): LogScope | undefined {
    const frame = storage.getStore();
    return frame?.active ? (frame.scope ?? undefined) : undefined;
}

/** Work for one tenant. No tenant means the work is the platform's, not the
 *  caller's outer tenant, so an outer scope is replaced, never inherited. */
export function runInTenantScope<T>(
    tenantId: string | null | undefined,
    fn: () => T
): T {
    return runInLogScope(tenantId ? {tenantId} : null, fn);
}

interface Closable {
    destroyed: boolean;
    once(event: 'close', listener: () => void): unknown;
}

// The only way to make a line its tenant may read; any other line is platform-only.
export function writeTenantSafe(
    tenantId: string,
    write: () => void,
    deviceId?: string
): void {
    const scope: LogScope = deviceId ? {tenantId, deviceId} : {tenantId};
    const frame: Frame = {scope, active: true, tenantSafe: true};
    try {
        storage.run(frame, write);
    } finally {
        frame.active = false;
    }
}

export function isTenantSafeLine(): boolean {
    const frame = storage.getStore();
    return frame?.active === true && frame.tenantSafe === true;
}

/** Work that outlives the call that starts it, such as an HTTP request: the
 *  scope ends when the connection closes, not when the first call returns. */
export function runUntilClosed(
    scope: LogScope | null | undefined,
    closable: Closable,
    fn: () => void
): void {
    let end: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
        end = resolve;
    });
    if (closable.destroyed) end();
    else closable.once('close', end);
    void runInLogScope(scope, () => {
        fn();
        return closed;
    });
}

// A device's tenant is read when the line is made. Read later, at delivery, a
// device that disconnected in between (its owner already forgotten) would turn
// its own last lines into lines of no tenant. The map that knows the owner
// registers itself here, so this module stays a leaf.
let tenantOfDevice: (deviceId: string) => string | undefined = () => undefined;

export function setDeviceTenantResolver(
    resolve: (deviceId: string) => string | undefined
): void {
    tenantOfDevice = resolve;
}

/** The tenant a line belongs to: the one the scope names, else its device's owner. */
export function tenantOfScope(scope: LogScope | undefined): string | undefined {
    if (scope === undefined) return undefined;
    return (
        scope.tenantId ??
        (scope.deviceId ? tenantOfDevice(scope.deviceId) : undefined)
    );
}
