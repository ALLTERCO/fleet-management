// rpc-core's caller factory port: how platform code gets the callers it runs
// RPC as, without naming the class that implements them. App binds it when
// the Nest container builds; the accessors throw while it is unbound.

import type {WebSocket} from 'ws';
import type {Caller} from './Caller';
import type {EffectiveShape, PrincipalType, Scope, user_t} from './types';

/** What a caller built from a user record carries besides the record. */
export interface SenderFromUserOptions {
    sourceIp?: string;
    socket?: WebSocket;
}

/** Every field a caller is built from, as a stored or hand-built sender carries them. */
export interface CallerFields {
    permissions: string[];
    roles: readonly string[];
    socket?: WebSocket;
    username?: string;
    displayName?: string;
    email?: string;
    emailVerified?: boolean;
    organizationId?: string;
    tenantPinned?: boolean;
    isPlatformAdmin?: boolean;
    userId?: string;
    trusted?: boolean;
    mfaPresent?: boolean;
    sourceIp?: string;
    v2Shape?: EffectiveShape;
    credentialBoundary?: Scope;
    credentialAudience?: readonly string[];
    principalType?: PrincipalType;
    /** Scoped credential this sender authenticated with, if any. */
    credentialId?: string;
}

/** Builds the callers RPC code runs as. */
export abstract class CallerFactory {
    /** A caller for a user record, without loading its access data. */
    public abstract build(
        user: user_t,
        options?: SenderFromUserOptions
    ): Caller;

    /** A caller for a user record with what sync checks read already loaded. */
    public abstract fromUser(
        user: user_t,
        options?: SenderFromUserOptions
    ): Promise<Caller>;

    /** A caller from stored or hand-built sender fields. */
    public abstract fromFields(fields: CallerFields): Caller;

    /** The one trusted backend-internal caller. */
    public abstract internal(): Caller;

    /** The one trusted plugin caller. */
    public abstract plugin(): Caller;
}

/** Thrown when a caller is asked for before app bound the factory. */
export const CALLER_FACTORY_UNBOUND = 'CALLER_FACTORY_UNBOUND';

export class CallerFactoryUnboundError extends Error {
    public readonly code = CALLER_FACTORY_UNBOUND;

    public constructor() {
        super(`${CALLER_FACTORY_UNBOUND}: the CallerFactory port is not bound`);
        this.name = 'CallerFactoryUnboundError';
    }
}

// One slot, filled by app when the Nest container builds.
const slot: {factory?: CallerFactory} = {};

export function setCallerFactory(factory: CallerFactory | undefined): void {
    slot.factory = factory;
}

function boundFactory(): CallerFactory {
    if (!slot.factory) throw new CallerFactoryUnboundError();
    return slot.factory;
}

/** The one trusted backend-internal caller. */
export function internalCaller(): Caller {
    return boundFactory().internal();
}

/** The one trusted plugin caller. */
export function pluginCaller(): Caller {
    return boundFactory().plugin();
}

/** A caller from stored or hand-built sender fields. */
export function callerFromFields(fields: CallerFields): Caller {
    return boundFactory().fromFields(fields);
}

/** A caller for a user record, without loading its access data. */
export function buildCaller(
    user: user_t,
    options?: SenderFromUserOptions
): Caller {
    return boundFactory().build(user, options);
}

/** A caller for a user record with what sync checks read already loaded. */
export function callerFromUser(
    user: user_t,
    options?: SenderFromUserOptions
): Promise<Caller> {
    return boundFactory().fromUser(user, options);
}
