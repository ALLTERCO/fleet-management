// The slot behind places-dashboards' alert-states port; app wiring fills it before boot.

import {NOT_WIRED} from '../../utils/placesDashboardsAlertStatesSlot.util';

import type {PlacesDashboardsAlertStates} from '../../../public/ports/placesDashboards.alertStates.port';

// One slot, filled by app wiring before boot.
const slot: {states?: PlacesDashboardsAlertStates} = {};

export function setPlacesDashboardsAlertStates(
    states: PlacesDashboardsAlertStates | undefined
): void {
    slot.states = states;
}

/** True when an alert in this state still wants a person to look; throws while unset. */
export function alertNeedsAttention(state: string | undefined): boolean {
    if (!slot.states) {
        throw new Error(NOT_WIRED);
    }
    return slot.states.alertNeedsAttention(state);
}
