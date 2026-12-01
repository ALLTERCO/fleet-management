// Per-socket SubscriberFilter store for the /client endpoint.
// Set via the Client.SetSubscription internal RPC, consulted by SessionStreamSender.
// Maintains a parallel connectionId index so snapshots can enumerate filters at
// shutdown and restore them on the next boot's reconnect.

import {Injectable} from '@nestjs/common';

import {
    type SubscriberFilter,
    SubscriberFilterRegistry
} from './webSubscriberFilter.service';

import type WebSocket from 'ws';

export interface SetSubscriptionParams {
    eventTypes?: string[];
    deviceIds?: string[];
}

export function buildFilterFromParams(
    params: SetSubscriptionParams
): SubscriberFilter {
    const filter: SubscriberFilter = {};
    if (Array.isArray(params.eventTypes) && params.eventTypes.length > 0) {
        filter.eventTypes = new Set(params.eventTypes);
    }
    if (Array.isArray(params.deviceIds) && params.deviceIds.length > 0) {
        filter.deviceIds = new Set(params.deviceIds);
    }
    return filter;
}

/** What ClientSubscriptionRegistry offers its takers. */
export interface ClientSubscriptionRegistryContract
    extends Pick<
        ClientSubscriptionRegistry,
        | 'getClientSubscription'
        | 'setClientSubscription'
        | 'attachConnectionId'
        | 'clearClientSubscription'
        | 'forgetConnectionId'
        | 'snapshotByConnectionId'
    > {}

@Injectable()
export class ClientSubscriptionRegistry
    implements ClientSubscriptionRegistryContract
{
    public constructor(
        private readonly bySocket: SubscriberFilterRegistry<WebSocket>
    ) {}

    private readonly byConnectionId = new Map<string, SubscriberFilter>();

    private readonly connectionIdBySocket = new WeakMap<WebSocket, string>();

    getClientSubscription(socket: WebSocket): SubscriberFilter | undefined {
        return this.bySocket.get(socket);
    }

    setClientSubscription(
        socket: WebSocket,
        filter: SubscriberFilter,
        connectionId?: string
    ): void {
        this.bySocket.set(socket, filter);
        const cid = connectionId ?? this.connectionIdBySocket.get(socket);
        if (cid) {
            this.byConnectionId.set(cid, filter);
            this.connectionIdBySocket.set(socket, cid);
        }
    }

    attachConnectionId(socket: WebSocket, connectionId: string): void {
        this.connectionIdBySocket.set(socket, connectionId);
        const existing = this.bySocket.get(socket);
        if (existing) this.byConnectionId.set(connectionId, existing);
    }

    clearClientSubscription(socket: WebSocket): void {
        this.bySocket.clear(socket);
        const cid = this.connectionIdBySocket.get(socket);
        if (cid) this.byConnectionId.delete(cid);
    }

    // Used by ConnectionContext on socket close to drop the connectionId index
    // even if the filter was never set (or was explicitly cleared).
    forgetConnectionId(socket: WebSocket): void {
        const cid = this.connectionIdBySocket.get(socket);
        if (!cid) return;
        // A resumed socket may already own this connectionId's entry.
        if (this.byConnectionId.get(cid) !== this.bySocket.get(socket)) return;
        this.byConnectionId.delete(cid);
    }

    snapshotByConnectionId(): Array<{
        connectionId: string;
        filter: SubscriberFilter;
    }> {
        const out: Array<{connectionId: string; filter: SubscriberFilter}> = [];
        for (const [connectionId, filter] of this.byConnectionId) {
            out.push({connectionId, filter});
        }
        return out;
    }
}
