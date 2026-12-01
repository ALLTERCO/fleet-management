import RpcError from '../../../rpc/types/RpcError';
import {getLogger} from '../../../shared/services/logging/logger';

import type {WebSocket} from 'ws';
import type {user_t} from '../../../rpc/types';

// Same category as the identity-access check; fetched on the (rare) deny paths only.
const LOG_CATEGORY = 'device-permissions';

/** May this user run a command on this device? The app passes it at web start. */
export type DeviceExecuteCheck = (
    user: user_t,
    shellyID: string,
    socket?: WebSocket
) => Promise<boolean>;

/** A connected device a relay sends its command to. */
export interface RelayDevice {
    sendRPC(
        method: string,
        params: unknown,
        emitMessage: boolean
    ): Promise<unknown>;
}

/** What a device relay asks the app; set by web start. */
export interface RelayHooks {
    /** May this user run a command on this device? */
    canExecuteOnDevice: DeviceExecuteCheck;
    /** Throws an RpcError when the relay rules refuse this call for this user. */
    assertMayRelay(
        user: user_t,
        call: {method: string; params: unknown},
        allowed: readonly string[]
    ): void;
    /** The connected device with this id, if any. */
    findDevice(shellyID: string): RelayDevice | undefined;
    /** The user a relay runs as when the caller gives none. */
    anonymousUser: user_t;
}

// One slot, filled by web start before the first socket or request.
const slot: {hooks?: RelayHooks} = {};

export function setRelayHooks(hooks: RelayHooks | undefined): void {
    slot.hooks = hooks;
}

/** Same name and signature as the identity-access check; denies when no check is set or it throws. */
export async function canExecuteOnDevice(
    user: user_t,
    shellyID: string,
    socket?: WebSocket
): Promise<boolean> {
    const check = slot.hooks?.canExecuteOnDevice;
    if (!check) {
        getLogger(LOG_CATEGORY).error(
            'no device check set, denying %s',
            shellyID
        );
        return false;
    }
    try {
        return await check(user, shellyID, socket);
    } catch (err) {
        getLogger(LOG_CATEGORY).error(
            'permission check failed for %s, denying',
            shellyID,
            {err}
        );
        return false;
    }
}

/** Throws when the relay rules refuse the call; refuses every call when no hooks are set. */
export function assertMayRelay(
    user: user_t,
    call: {method: string; params: unknown},
    allowed: readonly string[]
): void {
    const hooks = slot.hooks;
    if (!hooks) {
        throw RpcError.Domain('PermissionDenied', {
            message: 'Device relay is not set up',
            details: {reason: 'relay_hooks_unset'}
        });
    }
    hooks.assertMayRelay(user, call, allowed);
}

/** The connected device to relay to; none when no hooks are set. */
export function findDevice(shellyID: string): RelayDevice | undefined {
    return slot.hooks?.findDevice(shellyID);
}

/** The user for a caller without one; none when no hooks are set. */
export function anonymousUser(): user_t | undefined {
    return slot.hooks?.anonymousUser;
}
