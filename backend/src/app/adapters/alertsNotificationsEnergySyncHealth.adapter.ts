import {AlertsNotificationsEnergySyncHealth} from '../../modules/alerts-notifications/public/ports/alertsNotifications.energySyncHealth.port';
import {EnergyFacade} from '../../modules/energy/public/facade/energy.facade';

/** alerts-notifications' energy-sync-health port over energy's facade. */
export class AlertsNotificationsEnergySyncHealthAdapter
    implements AlertsNotificationsEnergySyncHealth
{
    public constructor(private readonly energy: () => Promise<EnergyFacade>) {}

    public async countOpenRejectedBlocksAll(): Promise<number> {
        const energy = await this.energy();
        return energy.countOpenRejectedBlocksAll();
    }

    public async countOpenRejectedBlocksByOrg(): Promise<Map<string, number>> {
        const energy = await this.energy();
        return energy.countOpenRejectedBlocksByOrg();
    }

    public async readEmSyncOldestId(): Promise<string | null> {
        const energy = await this.energy();
        return energy.readEmSyncOldestId();
    }
}
