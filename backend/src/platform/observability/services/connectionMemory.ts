import {observabilityConnectionMemory} from './ports/connectionMemory.slot';
import {liveGauge} from './processMetrics';

import type {
    ConnectionMemory,
    ObservabilityConnectionMemory
} from './observabilityConnectionMemory.service';

export type {ConnectionMemory} from './observabilityConnectionMemory.service';

type Api = ObservabilityConnectionMemory;

export function registerConnectionSource(
    ...args: Parameters<Api['registerConnectionSource']>
): void {
    observabilityConnectionMemory().registerConnectionSource(...args);
}

export function unregisterConnectionSource(
    ...args: Parameters<Api['unregisterConnectionSource']>
): void {
    observabilityConnectionMemory().unregisterConnectionSource(...args);
}

export function getConnectionMemory(
    ...args: Parameters<Api['getConnectionMemory']>
): ConnectionMemory {
    return observabilityConnectionMemory().getConnectionMemory(...args);
}

export function countBrowserSocketsOverPause(
    ...args: Parameters<Api['countBrowserSocketsOverPause']>
): number {
    return observabilityConnectionMemory().countBrowserSocketsOverPause(
        ...args
    );
}

liveGauge(
    'fm_ws_heap_per_connection_bytes',
    'Upper bound: JS heap and native buffers divided by open WebSockets',
    () => getConnectionMemory().heapPerConnectionKB * 1024
);
liveGauge(
    'fm_ws_buffered_bytes',
    'Bytes queued to send on all open WebSockets',
    () =>
        Object.values(getConnectionMemory().traffic).reduce(
            (sum, row) => sum + row.bufferedBytes,
            0
        )
);
