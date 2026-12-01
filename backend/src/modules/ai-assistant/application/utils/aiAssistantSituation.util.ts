import type {Concern} from '../types/aiAssistantSituation.types';
import type {SituationDevice} from '../types/aiAssistantSituationRows.types';

// Offline means unreachable; pending is a device still being admitted, not a fault
export function isOffline(device: SituationDevice): boolean {
    return device.presence === 'offline';
}

/** Devices in one place fail together when the place does. */
function groupByLocation(
    devices: SituationDevice[]
): Map<number, SituationDevice[]> {
    const byLocation = new Map<number, SituationDevice[]>();
    for (const device of devices) {
        if (device.locationId === undefined) continue;
        const list = byLocation.get(device.locationId) ?? [];
        list.push(device);
        byLocation.set(device.locationId, list);
    }
    return byLocation;
}

export function siteConcerns(
    offline: SituationDevice[],
    online: SituationDevice[],
    locationNames: Map<number, string>
): {concerns: Concern[]; accountedFor: Set<string>} {
    // A site is down when everything in it is; anything still talking means power is on
    const stillUp = new Set(
        online
            .map((device) => device.locationId)
            .filter((id): id is number => id !== undefined)
    );
    const concerns: Concern[] = [];
    const accountedFor = new Set<string>();
    for (const [locationId, behind] of groupByLocation(offline)) {
        // One device failing is not evidence about the site.
        if (stillUp.has(locationId) || behind.length < 2) continue;
        for (const device of behind) accountedFor.add(device.externalId);
        const place = locationNames.get(locationId) ?? `location ${locationId}`;
        concerns.push({
            kind: 'site_down',
            severity: 'critical',
            headline: `${behind.length} devices are offline and every one of them is at ${place}, with nothing there still reporting. Check the site before the devices.`,
            evidence: behind
                .slice(0, 8)
                .map((device) => device.name || device.externalId),
            deviceIds: behind.map((device) => device.externalId)
        });
    }
    return {concerns, accountedFor};
}
