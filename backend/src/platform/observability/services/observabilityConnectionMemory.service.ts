// Memory open WebSockets hold, per traffic kind (device, browser). Exact
// per-socket heap is not observable in Node; heapPerConnectionKB is an upper
// bound (all JS heap and native buffers over open sockets). The true cost per
// socket comes from a capacity test: heap at N sockets minus heap at 0, over N.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';

interface SocketLike {
    bufferedAmount: number;
    // ws joins the negotiated extension names, e.g. "permessage-deflate".
    extensions: string;
}

export interface ConnectionMemory {
    traffic: Record<
        string,
        {
            connections: number;
            bufferedBytes: number;
            maxBufferedBytes: number;
            compressed: number;
        }
    >;
    connections: number;
    heapPerConnectionKB: number;
}

/** What ObservabilityConnectionMemory offers its takers. */
export interface ObservabilityConnectionMemoryContract
    extends Pick<
        ObservabilityConnectionMemory,
        | 'registerConnectionSource'
        | 'unregisterConnectionSource'
        | 'getConnectionMemory'
        | 'countBrowserSocketsOverPause'
    > {}

@Injectable()
export class ObservabilityConnectionMemory
    implements ObservabilityConnectionMemoryContract
{
    private readonly sources = new Map<string, () => Iterable<SocketLike>>();

    registerConnectionSource(
        traffic: string,
        sockets: () => Iterable<SocketLike>
    ): void {
        this.sources.set(traffic, sockets);
    }

    unregisterConnectionSource(traffic: string): void {
        this.sources.delete(traffic);
    }

    getConnectionMemory(): ConnectionMemory {
        const traffic: ConnectionMemory['traffic'] = {};
        let connections = 0;
        for (const [name, sockets] of this.sources) {
            const row = {
                connections: 0,
                bufferedBytes: 0,
                maxBufferedBytes: 0,
                compressed: 0
            };
            for (const ws of sockets()) {
                row.connections++;
                row.bufferedBytes += ws.bufferedAmount;
                row.maxBufferedBytes = Math.max(
                    row.maxBufferedBytes,
                    ws.bufferedAmount
                );
                if (ws.extensions.includes('permessage-deflate'))
                    row.compressed++;
            }
            traffic[name] = row;
            connections += row.connections;
        }
        const {heapUsed, external} = process.memoryUsage();
        return {
            traffic,
            connections,
            heapPerConnectionKB:
                connections === 0
                    ? 0
                    : Math.round((heapUsed + external) / connections / 1024)
        };
    }

    // Open browser sockets past the sender pause threshold right now.
    countBrowserSocketsOverPause(): number {
        let count = 0;
        for (const ws of this.sources.get('client')?.() ?? []) {
            if (ws.bufferedAmount > tuning.ws.senderPauseBytes) count++;
        }
        return count;
    }
}
