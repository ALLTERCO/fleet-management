import type {Caller} from '../../../rpc/Caller';
import type {user_t} from '../../../rpc/types';

/** What a client socket asks about its user. The app passes it at web start. */
export interface SessionAuthHooks {
    /** The user a bearer token belongs to, or undefined when it is not valid. */
    userFromToken(
        token: string | undefined,
        sourceIp?: string
    ): Promise<user_t | undefined>;
    /** When the cached token expires (epoch ms), or undefined when unknown. */
    tokenExpiryMs(token: string): number | undefined;
    /** May a credential with this audience open a client socket? */
    allowsClientSocket(audience: string[] | undefined): boolean;
    /** Is this sender provider support? */
    isProviderSupport(sender: Caller): boolean;
    /** Drops every listener still held for a closed session's sender. */
    releaseSender(sender: Caller): void;
}

// One slot, filled by web start before the first socket.
const slot: {hooks?: SessionAuthHooks} = {};

export function setSessionAuthHooks(hooks: SessionAuthHooks | undefined): void {
    slot.hooks = hooks;
}

/** The user for this token; no user while no hooks are set. */
export async function userFromToken(
    token: string | undefined,
    sourceIp?: string
): Promise<user_t | undefined> {
    if (!slot.hooks) return undefined;
    return slot.hooks.userFromToken(token, sourceIp);
}

/** The token's cached expiry; undefined while unset on purpose: no token session can exist then, because userFromToken and allowsClientSocket deny. */
export function tokenExpiryMs(token: string): number | undefined {
    return slot.hooks?.tokenExpiryMs(token);
}

/** May this audience open a client socket; never while no hooks are set. */
export function allowsClientSocket(audience: string[] | undefined): boolean {
    return slot.hooks?.allowsClientSocket(audience) ?? false;
}

/** Whether the sender is provider support; never while no hooks are set. */
export function isProviderSupport(sender: Caller): boolean {
    return slot.hooks?.isProviderSupport(sender) ?? false;
}

/** Releases what the app still holds for this sender; nothing while no hooks are set. */
export function releaseSender(sender: Caller): void {
    slot.hooks?.releaseSender(sender);
}
