// The slot behind alerts-notifications' energy-sync-health port; app wiring fills it before boot.
import type {AlertsNotificationsEnergySyncHealth} from '../../../public/ports/alertsNotifications.energySyncHealth.port';

const NOT_WIRED = 'Alerts-notifications energy sync health port is not wired';

// One slot, filled by app wiring before boot.
const slot: {health?: AlertsNotificationsEnergySyncHealth} = {};

export function setAlertsNotificationsEnergySyncHealth(
    health: AlertsNotificationsEnergySyncHealth | undefined
): void {
    slot.health = health;
}

/** Open rejected sync blocks across all organizations; rejects while unset. */
export function countOpenRejectedBlocksAll(): Promise<number> {
    return slot.health
        ? slot.health.countOpenRejectedBlocksAll()
        : Promise.reject(new Error(NOT_WIRED));
}

/** Open rejected sync blocks per organization id; rejects while unset. */
export function countOpenRejectedBlocksByOrg(): Promise<Map<string, number>> {
    return slot.health
        ? slot.health.countOpenRejectedBlocksByOrg()
        : Promise.reject(new Error(NOT_WIRED));
}

/** Id of the oldest sync stream entry, null when empty; rejects while unset. */
export function readEmSyncOldestId(): Promise<string | null> {
    return slot.health
        ? slot.health.readEmSyncOldestId()
        : Promise.reject(new Error(NOT_WIRED));
}
