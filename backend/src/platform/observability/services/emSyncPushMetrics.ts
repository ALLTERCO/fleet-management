import {observabilityEmSyncPushMetrics} from './ports/emSyncPushMetrics.slot';

import type {ObservabilityEmSyncPushMetrics} from './observabilityEmSyncPushMetrics.service';

export {emModelLabel} from './observabilityEmSyncPushMetrics.service';

type Api = ObservabilityEmSyncPushMetrics;

export function recordEmSyncPushDelay(
    ...args: Parameters<Api['recordEmSyncPushDelay']>
): void {
    observabilityEmSyncPushMetrics().recordEmSyncPushDelay(...args);
}
