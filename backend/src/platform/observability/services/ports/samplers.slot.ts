// The slot behind the observability samplers; the Nest provider is the same instance.

import {ObservabilitySamplersFactory} from '../observabilitySamplersFactory.service';

import type {ObservabilitySamplers} from '../observabilitySamplers.service';

const slot: {samplers?: ObservabilitySamplers} = {};

/** The samplers; created on first use so callers before boot and tests still work. */
export function observabilitySamplers(): ObservabilitySamplers {
    slot.samplers ??= ObservabilitySamplersFactory.create();
    return slot.samplers;
}
