import {Injectable} from '@nestjs/common';

import {readyBluAssistConnectionTracker} from './ports/bluAssistConnectionTracker.slot';

// FM-side tracking of active GATTC connections per BLU Assistant.
// Source of truth is the device firmware (5-slot pool); this map is a hint
// for the UI. Synced via Connect/Disconnect handler calls and reconciled on
// Connection.List queries.

const MAX_PER_DEVICE = 5;

export interface BluAssistConnection {
    conn_id: number;
    addr: string;
    openedAt: number;
    discoveredAt?: number;
    mtu?: number;
}

export {MAX_PER_DEVICE};

/** What BluAssistConnectionTracker offers its takers. */
export interface BluAssistConnectionTrackerContract
    extends Pick<
        BluAssistConnectionTracker,
        | 'recordConnect'
        | 'recordDisconnect'
        | 'markDiscovered'
        | 'listConnections'
        | 'clearDevice'
    > {}

@Injectable()
export class BluAssistConnectionTracker
    implements BluAssistConnectionTrackerContract
{
    // shellyID → conn_id → connection
    private readonly connections = new Map<
        string,
        Map<number, BluAssistConnection>
    >();

    private bucket(shellyID: string): Map<number, BluAssistConnection> {
        let b = this.connections.get(shellyID);
        if (!b) {
            b = new Map();
            this.connections.set(shellyID, b);
        }
        return b;
    }

    recordConnect(
        shellyID: string,
        entry: Omit<BluAssistConnection, 'openedAt'> & {openedAt?: number}
    ): void {
        const b = this.bucket(shellyID);
        if (b.size >= MAX_PER_DEVICE && !b.has(entry.conn_id)) {
            // Defensive: device should reject before us, but if FM and firmware
            // disagree we drop the oldest to stay consistent with the device.
            const oldest = [...b.values()].sort(
                (x, y) => x.openedAt - y.openedAt
            )[0];
            if (oldest) b.delete(oldest.conn_id);
        }
        b.set(entry.conn_id, {
            conn_id: entry.conn_id,
            addr: entry.addr,
            openedAt: entry.openedAt ?? Date.now(),
            discoveredAt: entry.discoveredAt,
            mtu: entry.mtu
        });
    }

    recordDisconnect(
        shellyID: string,
        selector: {conn_id?: number; addr?: string}
    ): void {
        const b = this.bucket(shellyID);
        if (selector.conn_id !== undefined) {
            b.delete(selector.conn_id);
            return;
        }
        if (selector.addr !== undefined) {
            for (const [id, entry] of b) {
                if (entry.addr === selector.addr) b.delete(id);
            }
        }
    }

    markDiscovered(shellyID: string, conn_id: number): void {
        const b = this.bucket(shellyID);
        const entry = b.get(conn_id);
        if (entry) entry.discoveredAt = Date.now();
    }

    listConnections(shellyID: string): BluAssistConnection[] {
        const b = this.connections.get(shellyID);
        if (!b) return [];
        return [...b.values()].sort((a, b2) => a.openedAt - b2.openedAt);
    }

    clearDevice(shellyID: string): void {
        this.connections.delete(shellyID);
    }
}

export function recordConnect(
    ...args: Parameters<BluAssistConnectionTracker['recordConnect']>
): ReturnType<BluAssistConnectionTracker['recordConnect']> {
    return readyBluAssistConnectionTracker().recordConnect(...args);
}

export function recordDisconnect(
    ...args: Parameters<BluAssistConnectionTracker['recordDisconnect']>
): ReturnType<BluAssistConnectionTracker['recordDisconnect']> {
    return readyBluAssistConnectionTracker().recordDisconnect(...args);
}

export function markDiscovered(
    ...args: Parameters<BluAssistConnectionTracker['markDiscovered']>
): ReturnType<BluAssistConnectionTracker['markDiscovered']> {
    return readyBluAssistConnectionTracker().markDiscovered(...args);
}

export function listConnections(
    ...args: Parameters<BluAssistConnectionTracker['listConnections']>
): ReturnType<BluAssistConnectionTracker['listConnections']> {
    return readyBluAssistConnectionTracker().listConnections(...args);
}

export function clearDevice(
    ...args: Parameters<BluAssistConnectionTracker['clearDevice']>
): ReturnType<BluAssistConnectionTracker['clearDevice']> {
    return readyBluAssistConnectionTracker().clearDevice(...args);
}
