// Monitoring for browser WebSocket clients under concurrent load. When a client
// can't keep up, its socket send-buffer grows past the pause threshold and the
// server either pauses (Redis path) or drops events (in-memory path) for it.
// That backpressure is the first thing that breaks as more browsers connect, so
// we count it and keep the recent strugglers — which client, how backed up.

import {Injectable} from '@nestjs/common';

import {pushRing} from '../utils/util/ringBuffer';
import {countBrowserSocketsOverPause} from './connectionMemory';
import {incrementLabeledCounter} from './counters';
import {liveGauge} from './processMetrics';
import {getLevel} from './samplers';
import {type WindowQuery, windowedTopN} from './windowedTopN';

const RING_SIZE = 100;

// Scrape-time gauge so Grafana can chart struggling clients against the
// connected-client count and spot the concurrent-load breaking point.
liveGauge(
    'fm_ws_struggling_clients',
    'Browser WS clients in the recent backpressure ring',
    () => getWsClientHealthStats().strugglingClients
);

export interface StrugglingClient {
    clientId: string;
    bufferedBytes: number;
    // 'paused' = events held back (durable Redis path); 'dropped' = events lost.
    action: 'paused' | 'dropped';
    ts: number;
}

export interface WsClientHealthStats {
    strugglingClients: number;
    worstBufferedBytes: number;
    // Live: open browser sockets past the pause threshold at snapshot time.
    currentStrugglingClients: number;
    // Ring coverage: entry count and oldest/newest entry time (epoch ms, null when empty).
    // Count is null below level 2, where the ring is not recorded.
    retainedIncidents: number | null;
    retainedOldestTs: number | null;
    retainedNewestTs: number | null;
}

/** What WsClientHealth offers its takers. */
export interface WsClientHealthContract
    extends Pick<
        WsClientHealth,
        'record' | 'list' | 'query' | 'stats' | 'reset'
    > {}

@Injectable()
export class WsClientHealth implements WsClientHealthContract {
    private readonly strugglers: StrugglingClient[] = [];

    // One client hit backpressure. Cheap (a gated labeled increment) so it is safe
    // on the broadcast hot path even with thousands of connected browsers.
    record(event: {
        clientId: string;
        bufferedBytes: number;
        action: 'paused' | 'dropped';
    }): void {
        incrementLabeledCounter('ws_client_backpressure_total', {
            action: event.action
        });
        if (getLevel() < 2) return;
        pushRing(
            this.strugglers,
            {
                clientId: event.clientId,
                bufferedBytes: event.bufferedBytes,
                action: event.action,
                ts: Date.now()
            },
            RING_SIZE
        );
    }

    list(): StrugglingClient[] {
        return [...this.strugglers];
    }

    // Worst-buffered-first within the window, for the in-app Slow Operations view.
    query(query: WindowQuery): StrugglingClient[] {
        return windowedTopN(this.strugglers, query, (s) => s.bufferedBytes);
    }

    // Compact summary for the in-app monitor: distinct clients in the retained
    // ring, the worst send-buffer seen, the ring's time span, and the live count.
    stats(): WsClientHealthStats {
        const ids = new Set<string>();
        let worstBufferedBytes = 0;
        for (const s of this.strugglers) {
            ids.add(s.clientId);
            if (s.bufferedBytes > worstBufferedBytes) {
                worstBufferedBytes = s.bufferedBytes;
            }
        }
        return {
            strugglingClients: ids.size,
            worstBufferedBytes,
            currentStrugglingClients: countBrowserSocketsOverPause(),
            retainedIncidents: getLevel() < 2 ? null : this.strugglers.length,
            retainedOldestTs: this.strugglers[0]?.ts ?? null,
            retainedNewestTs: this.strugglers.at(-1)?.ts ?? null
        };
    }

    reset(): void {
        this.strugglers.length = 0;
    }
}

/** What WsClientHealthFactory offers its takers. */
export interface WsClientHealthFactoryContract
    extends Pick<WsClientHealthFactory, 'build'> {}

/** Builds the health ring; the holder calls it because callers run before Nest boots. */
@Injectable()
export class WsClientHealthFactory implements WsClientHealthFactoryContract {
    static create(): WsClientHealth {
        return new WsClientHealthFactory().build();
    }

    build(): WsClientHealth {
        return new WsClientHealth();
    }
}

// Created on first use so callers before boot and tests still work.
const holder: {instance?: WsClientHealth} = {};

/** The ws client health ring, created on first use. */
export function readyWsClientHealth(): WsClientHealth {
    holder.instance ??= WsClientHealthFactory.create();
    return holder.instance;
}

export function recordBackpressure(
    event: Parameters<WsClientHealth['record']>[0]
): void {
    readyWsClientHealth().record(event);
}

export function getStrugglingClients(): StrugglingClient[] {
    return readyWsClientHealth().list();
}

export function queryStrugglingClients(query: WindowQuery): StrugglingClient[] {
    return readyWsClientHealth().query(query);
}

export function getWsClientHealthStats(): WsClientHealthStats {
    return readyWsClientHealth().stats();
}

export function resetWsClientHealth(): void {
    readyWsClientHealth().reset();
}
