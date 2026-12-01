// The slot behind the composer log; the Nest provider is the same instance.

import {DevicesComposerLogFactory} from '../devicesComposerLogFactory.service';

import type {DevicesComposerLog} from '../devicesComposerLog.service';

const slot: {instance?: DevicesComposerLog} = {};

/** The composer log; created on first use so callers before boot and tests still work. */
export function composerLog(): DevicesComposerLog {
    slot.instance ??= DevicesComposerLogFactory.create();
    return slot.instance;
}
