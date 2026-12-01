// Methods the service account may never run, whatever its token says; the catalog generator should import it.

import {Injectable} from '@nestjs/common';
import RpcError from '@platform/rpc/types/RpcError';

import {isDeniedForNodeRedService} from '../../utils/automationNodeRedServiceDenylist.util';
import {
    isNodeRedServiceSender,
    isNodeRedServiceUser
} from '../../utils/nodeRed/serviceIdentity.utils';

import type {Caller} from '@platform/rpc/Caller';
import type {user_t} from '@platform/rpc/types';
import type {NodeRedServiceCall} from '../../../public/types/automation.types';

/** Refuses a denied call when the caller is the Node-RED service account. */
export function assertNodeRedServiceMayCall(
    sender: Caller,
    call: NodeRedServiceCall
): void {
    if (!isNodeRedServiceSender(sender)) return;
    if (!isDeniedForNodeRedService(call)) return;
    throw RpcError.Domain('PermissionDenied', {
        message: 'Node-RED automations may not call this method'
    });
}

/** The raw device relay check the web start hands to the relay hooks. */
interface NodeRedRelayCheck {
    assertNodeRedServiceMayRelay(
        user: user_t,
        call: NodeRedServiceCall,
        allowed: readonly string[]
    ): void;
}

/** Holds the configured relay allow-list and checks raw relays against it. */
@Injectable()
export class NodeRedServiceDenylist implements NodeRedRelayCheck {
    private relayAllowSource: readonly string[] | undefined;
    private relayAllowSet: ReadonlySet<string> = new Set();

    /** Raw device relay for the service user: only allow-listed methods, and those still meet the denylist. */
    public assertNodeRedServiceMayRelay(
        user: user_t,
        call: NodeRedServiceCall,
        allowed: readonly string[]
    ): void {
        if (!isNodeRedServiceUser(user)) return;
        const listed = this.relayAllowList(allowed).has(
            call.method.trim().toLowerCase()
        );
        if (listed && !isDeniedForNodeRedService(call)) return;
        throw RpcError.Domain('PermissionDenied', {
            message: 'Node-RED automations may not relay this method',
            details: {
                reason: listed ? 'method_denylisted' : 'not_in_relay_list'
            }
        });
    }

    // Rebuilt only when the configured list changes, so the check is one lookup.
    private relayAllowList(configured: readonly string[]): ReadonlySet<string> {
        if (this.relayAllowSource !== configured) {
            this.relayAllowSource = configured;
            this.relayAllowSet = new Set(
                configured.map((method) => method.trim().toLowerCase())
            );
        }
        return this.relayAllowSet;
    }
}
