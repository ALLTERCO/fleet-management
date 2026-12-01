import type {shelly_presence_t} from '@platform/rpc/types';

export interface SituationDevice {
    /** The device id the rest of the API takes, from `shellyID` on the row. */
    externalId: string;
    name?: string;
    locationId?: number;
    /** The shared fleet-wide presence vocabulary, not a loose string. */
    presence: shelly_presence_t | 'unknown';
}

export interface SituationAlert {
    id?: number;
    severity?: string;
    /** The alert's own words. `title` on the wire, not `summary`. */
    title?: string;
    /** What it fired about: a device id, a group id, a location id. */
    subjectId?: string;
    ruleKind?: string;
}
