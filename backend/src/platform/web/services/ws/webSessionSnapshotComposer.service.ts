// Composes a SessionSnapshot for shutdown by joining:
//   - sessionStreamRegistry  → connectionId per live socket (client-visible)
//   - ConnectionContext      → userId per live socket
//   - clientSubscriptionRegistry → filter per connectionId

import {Injectable} from '@nestjs/common';

import {ClientConnections} from './webClientConnections.service';
import {ClientSubscriptionRegistry} from './webClientSubscriptionRegistry.service';
import {buildSnapshot, type SessionRecord} from './webSessionSnapshot.service';
import {SessionStreamRegistry} from './webSessionStreamRegistry.service';

import type {SubscriberFilter} from './webSubscriberFilter.service';

function toRecord(
    userId: SessionRecord['userId'],
    connectionId: string,
    filtersByConnectionId: Map<string, SubscriberFilter>
): SessionRecord {
    const filter = filtersByConnectionId.get(connectionId);
    const deviceIds = filter?.deviceIds ? Array.from(filter.deviceIds) : [];
    const eventTypes = filter?.eventTypes
        ? Array.from(filter.eventTypes)
        : undefined;
    const record: SessionRecord = {userId, connectionId, deviceIds};
    if (eventTypes) record.eventTypes = eventTypes;
    return record;
}

/** What SessionSnapshotComposer offers its takers. */
export interface SessionSnapshotComposerContract
    extends Pick<SessionSnapshotComposer, 'composeSnapshot'> {}

@Injectable()
export class SessionSnapshotComposer
    implements SessionSnapshotComposerContract
{
    public constructor(
        private readonly streams: SessionStreamRegistry,
        private readonly subscriptions: ClientSubscriptionRegistry,
        private readonly connections: ClientConnections
    ) {}

    composeSnapshot() {
        const filtersByConnectionId = new Map<string, SubscriberFilter>();
        for (const {
            connectionId,
            filter
        } of this.subscriptions.snapshotByConnectionId()) {
            filtersByConnectionId.set(connectionId, filter);
        }
        const records: SessionRecord[] = [];
        for (const {socket, connectionId} of this.streams.snapshotBindings()) {
            const userId = this.connections.lookupUserIdBySocket(socket);
            if (userId === undefined) continue;
            records.push(toRecord(userId, connectionId, filtersByConnectionId));
        }
        return buildSnapshot(records);
    }
}
