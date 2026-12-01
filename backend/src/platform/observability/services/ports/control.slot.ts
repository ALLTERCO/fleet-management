// The slot behind the observability on/off control; the Nest provider is the same instance.

import {ObservabilityControlFactory} from '../observabilityControlFactory.service';

import type {ObservabilityControl} from '../observabilityControl.service';

const slot: {instance?: ObservabilityControl} = {};

/** The control; created on first use so callers before boot and tests still work. */
export function observabilityControl(): ObservabilityControl {
    slot.instance ??= ObservabilityControlFactory.create();
    return slot.instance;
}
