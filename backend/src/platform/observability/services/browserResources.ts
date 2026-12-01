import {observabilityBrowserResources} from './ports/browserResources.slot';

import type {SystemBrowserResourcesResponse} from '../../../types/api/system';
import type {ObservabilityBrowserResources} from './observabilityBrowserResources.service';

type Api = ObservabilityBrowserResources;

export function resetBrowserResources(): void {
    observabilityBrowserResources().resetBrowserResources();
}

export function recordBrowserResources(
    ...args: Parameters<Api['recordBrowserResources']>
): void {
    observabilityBrowserResources().recordBrowserResources(...args);
}

export function readBrowserResources(
    ...args: Parameters<Api['readBrowserResources']>
): SystemBrowserResourcesResponse {
    return observabilityBrowserResources().readBrowserResources(...args);
}
