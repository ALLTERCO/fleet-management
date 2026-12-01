// The slot behind eventLoopWindow; the Nest provider is the same instance.

import {ObservabilityEventLoopWindowFactory} from '../observabilityEventLoopWindowFactory.service';

import type {ObservabilityEventLoopWindow} from '../observabilityEventLoopWindow.service';

const slot: {instance?: ObservabilityEventLoopWindow} = {};

/** The eventLoopWindow provider; created on first use so callers before boot and tests still work. */
export function observabilityEventLoopWindow(): ObservabilityEventLoopWindow {
    slot.instance ??= ObservabilityEventLoopWindowFactory.create();
    return slot.instance;
}
