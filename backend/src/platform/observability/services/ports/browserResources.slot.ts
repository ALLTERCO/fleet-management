// The slot behind the browser resources store; the Nest provider is the same instance.

import {ObservabilityBrowserResourcesFactory} from '../observabilityBrowserResourcesFactory.service';

import type {ObservabilityBrowserResources} from '../observabilityBrowserResources.service';

const slot: {store?: ObservabilityBrowserResources} = {};

/** The store; created on first use so callers before boot and tests still work. */
export function observabilityBrowserResources(): ObservabilityBrowserResources {
    slot.store ??= ObservabilityBrowserResourcesFactory.create();
    return slot.store;
}
