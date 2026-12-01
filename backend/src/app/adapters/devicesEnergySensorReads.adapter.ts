import {Injectable} from '@nestjs/common';

import {DevicesEnergySensorReads} from '../../modules/devices/public/ports/devices.energySensorReads.port';
import {defaultEnergyRepository} from '../../modules/energy/adapters/repositories/energyRepository';
import {SensorRepository} from '../../modules/energy/adapters/repositories/sensorRepository';
import * as energyQueryHandler from '../../modules/energy/application/services/energy/queryHandler';

import type {
    DevicesResolvedScope,
    DevicesScopeSelector,
    DevicesScopeSender,
    DevicesScopeShellyIDsQuery,
    DevicesScopeSource,
    DevicesSensorEventsQuery,
    DevicesSensorEventsRow,
    DevicesSensorNumericQuery,
    DevicesSensorNumericRow,
    DevicesSensorSenderCapabilities
} from '../../modules/devices/public/types/devices.energySensorReads.types';
import type {DevicesVirtualSourceOrganization} from '../../modules/devices/public/types/devices.virtualRoleHistory.types';

/** devices' energy sensor reads port over energy's query handler. */
@Injectable()
export class DevicesEnergySensorReadsAdapter
    implements DevicesEnergySensorReads
{
    public constructor(private readonly sensors: SensorRepository) {}

    public virtualSourceOrganization(
        organizationId: string | null | undefined,
        sender: DevicesSensorSenderCapabilities
    ): DevicesVirtualSourceOrganization {
        return energyQueryHandler.virtualSourceOrganization(
            organizationId,
            sender
        );
    }

    public resolveScope(
        sender: DevicesScopeSender,
        selector: DevicesScopeSelector,
        scopeSource: DevicesScopeSource
    ): Promise<DevicesResolvedScope> {
        return energyQueryHandler.resolveScope(sender, selector, scopeSource);
    }

    public senderCanCrossOrganizations(
        sender: DevicesSensorSenderCapabilities
    ): boolean {
        return energyQueryHandler.senderCanCrossOrganizations(sender);
    }

    public async queryDefaultSensorEvents(
        opts: DevicesSensorEventsQuery
    ): Promise<DevicesSensorEventsRow[]> {
        return this.sensors.queryEvents(opts);
    }

    public async queryDefaultSensorNumeric(
        opts: DevicesSensorNumericQuery
    ): Promise<DevicesSensorNumericRow[]> {
        return this.sensors.queryNumeric(opts);
    }

    public async resolveDefaultScopeShellyIDs(
        opts: DevicesScopeShellyIDsQuery
    ): Promise<string[]> {
        return (await defaultEnergyRepository()).resolveScopeShellyIDs(opts);
    }

    public async resolveDefaultGroupDevices(
        groupId: number,
        organizationId: string
    ): Promise<DevicesResolvedScope> {
        return (await defaultEnergyRepository()).resolveGroupDevices(
            groupId,
            organizationId
        );
    }

    public async resolveDefaultDevices(
        shellyIDs: readonly string[]
    ): Promise<DevicesResolvedScope> {
        return (await defaultEnergyRepository()).resolveDevices(shellyIDs);
    }

    public async resolveDefaultFleetDevices(): Promise<DevicesResolvedScope> {
        return (await defaultEnergyRepository()).resolveFleetDevices();
    }
}
