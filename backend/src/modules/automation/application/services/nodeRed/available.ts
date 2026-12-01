/** Callers must tell "no automations" from "no Node-RED here": the first reads as vanished automations. */

import {tuning} from '@platform/config/tuning';

export function nodeRedAvailable(): boolean {
    return tuning.nodeRed.enabled;
}
