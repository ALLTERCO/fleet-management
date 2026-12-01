import {Injectable} from '@nestjs/common';

import {AlertsNotificationsFacade} from '../../modules/alerts-notifications/public/facade/alertsNotifications.facade';
import {WaitingRoom} from '../../modules/device-connection/application/services/WaitingRoom';
import {DeviceConnectionFacade} from '../../modules/device-connection/public/facade/deviceConnection.facade';
import {DevicesDeviceLifecycle} from '../../modules/devices/public/ports/devices.deviceLifecycle.port';

import type {
    DeletedDeviceAlertsInput,
    ResolvedAlertRow
} from '../../modules/alerts-notifications/public/types/alertsNotifications.types';

/**
 * devices' device lifecycle port over device-connection's and
 * alerts-notifications' facades and the waiting room.
 */
@Injectable()
export class DevicesDeviceLifecycleAdapter implements DevicesDeviceLifecycle {
    public constructor(
        private readonly deviceConnection: DeviceConnectionFacade,
        private readonly alerts: AlertsNotificationsFacade,
        private readonly waitingRoom: WaitingRoom
    ) {}

    public excludeRetired<T extends {shellyID: string}>(
        devices: readonly T[]
    ): T[] {
        return this.deviceConnection.excludeRetired(devices);
    }

    public isDeleted(externalId: string): boolean {
        return this.deviceConnection.isDeleted(externalId);
    }

    public markDeleted(externalId: string): void {
        this.deviceConnection.markDeleted(externalId);
    }

    public markRetired(externalId: string): void {
        this.deviceConnection.markRetired(externalId);
    }

    public markRestored(externalId: string): void {
        this.deviceConnection.markRestored(externalId);
    }

    public denyDevice(id: number, username?: string): Promise<boolean> {
        return this.waitingRoom.denyDevice(id, username);
    }

    public async resolveOpenAlertsForDeletedDevice(
        input: DeletedDeviceAlertsInput
    ): Promise<ResolvedAlertRow[]> {
        return this.alerts.resolveOpenAlertsForDeletedDevice(input);
    }

    public emitResolvedAlerts(rows: readonly ResolvedAlertRow[]): void {
        this.alerts.emitResolvedAlerts(rows);
    }
}
