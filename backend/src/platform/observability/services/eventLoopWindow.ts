import {observabilityEventLoopWindow} from './ports/eventLoopWindow.slot';

import type {ObservabilityEventLoopWindow} from './observabilityEventLoopWindow.service';

export {
    readDelayWindow,
    readUtilizationWindow
} from './observabilityEventLoopWindow.service';

export type {
    DelayHistogram,
    EventLoopDelayWindow,
    EventLoopTotals,
    EventLoopWindow,
    EventLoopWindowOptions
} from './observabilityEventLoopWindow.service';

type Api = ObservabilityEventLoopWindow;

export function startEventLoopWindow(
    ...args: Parameters<Api['startEventLoopWindow']>
): void {
    observabilityEventLoopWindow().startEventLoopWindow(...args);
}

export function stopEventLoopWindow(
    ...args: Parameters<Api['stopEventLoopWindow']>
): void {
    observabilityEventLoopWindow().stopEventLoopWindow(...args);
}

export function takeEventLoopWindow(
    ...args: Parameters<Api['takeEventLoopWindow']>
): ReturnType<Api['takeEventLoopWindow']> {
    return observabilityEventLoopWindow().takeEventLoopWindow(...args);
}

export function eventLoopTotals(
    ...args: Parameters<Api['eventLoopTotals']>
): ReturnType<Api['eventLoopTotals']> {
    return observabilityEventLoopWindow().eventLoopTotals(...args);
}
