// virtual-devices' read and source lookups for other modules (TARGET 6.4): every method forwards
// to today's module function; nothing is kept here and nothing runs at construction.

import {Injectable} from '@nestjs/common';

import * as bluetoothRepository from '../../adapters/repositories/virtualDevice/bluetoothRepository';
import * as historyRepository from '../../adapters/repositories/virtualDevice/historyRepository';
import * as profileRepository from '../../adapters/repositories/virtualDevice/profileRepository';
import * as consumptionWindow from '../../application/services/virtualDevice/consumptionWindow';
import * as deviceListEntry from '../../application/services/virtualDevice/deviceListEntry';
import * as deviceListIntegration from '../../application/services/virtualDevice/deviceListIntegration';
import * as energySources from '../../application/services/virtualDevice/energySources';
import * as logicalEnergy from '../../application/services/virtualDevice/logicalEnergy';
import * as readModel from '../../application/services/virtualDevice/readModel';
import * as repository from '../../application/services/virtualDevice/repository';
import * as roleProjection from '../../application/services/virtualDevice/roleProjection';
import * as sourceAccessPolicy from '../../application/services/virtualDevice/sourceAccessPolicy';
import * as connectorSourceAdapters from '../../application/utils/virtualDevice/connectorSourceAdapters';

type SourceOf<F> = F extends (
    sender: never,
    sources: ReadonlyMap<number, readonly (infer U)[]>,
    ...rest: never[]
) => unknown
    ? U
    : never;

/** The virtual-device reads, snapshots and energy sources other modules use. */
@Injectable()
export class VirtualDevicesReadsFacade {
    /** Forwards to bluetoothRepository.listBluetoothDevices. */
    public listBluetoothDevices(
        ...args: Parameters<typeof bluetoothRepository.listBluetoothDevices>
    ) {
        return bluetoothRepository.listBluetoothDevices(...args);
    }

    /** Forwards to bluetoothRepository.getBluetoothDevice. */
    public getBluetoothDevice(
        ...args: Parameters<typeof bluetoothRepository.getBluetoothDevice>
    ) {
        return bluetoothRepository.getBluetoothDevice(...args);
    }

    /** Forwards to bluetoothRepository.listBluetoothDevicesByExternalIds. */
    public listBluetoothDevicesByExternalIds(
        ...args: Parameters<
            typeof bluetoothRepository.listBluetoothDevicesByExternalIds
        >
    ) {
        return bluetoothRepository.listBluetoothDevicesByExternalIds(...args);
    }

    /** Forwards to deviceListEntry.virtualDeviceToListJSON. */
    public virtualDeviceToListJSON(
        ...args: Parameters<typeof deviceListEntry.virtualDeviceToListJSON>
    ) {
        return deviceListEntry.virtualDeviceToListJSON(...args);
    }

    /** Forwards to deviceListEntry.bluetoothTransportHealth. */
    public bluetoothTransportHealth(
        ...args: Parameters<typeof deviceListEntry.bluetoothTransportHealth>
    ) {
        return deviceListEntry.bluetoothTransportHealth(...args);
    }

    /** Forwards to deviceListEntry.bluetoothDeviceDisplayName. */
    public bluetoothDeviceDisplayName(
        ...args: Parameters<typeof deviceListEntry.bluetoothDeviceDisplayName>
    ) {
        return deviceListEntry.bluetoothDeviceDisplayName(...args);
    }

    /** Forwards to deviceListIntegration.createDeviceCollectorSnapshotFetcher. */
    public createDeviceCollectorSnapshotFetcher(
        ...args: Parameters<
            typeof deviceListIntegration.createDeviceCollectorSnapshotFetcher
        >
    ) {
        return deviceListIntegration.createDeviceCollectorSnapshotFetcher(
            ...args
        );
    }

    /** Forwards to deviceListIntegration.bluetoothDeviceSnapshot. */
    public bluetoothDeviceSnapshot(
        ...args: Parameters<
            typeof deviceListIntegration.bluetoothDeviceSnapshot
        >
    ) {
        return deviceListIntegration.bluetoothDeviceSnapshot(...args);
    }

    /** Forwards to deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus. */
    public enrichBluetoothDeviceWithGatewayStatus(
        ...args: Parameters<
            typeof deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus
        >
    ) {
        return deviceListIntegration.enrichBluetoothDeviceWithGatewayStatus(
            ...args
        );
    }

    /** Forwards to deviceListIntegration.bluetoothPrimaryGatewaySnapshot. */
    public bluetoothPrimaryGatewaySnapshot(
        ...args: Parameters<
            typeof deviceListIntegration.bluetoothPrimaryGatewaySnapshot
        >
    ) {
        return deviceListIntegration.bluetoothPrimaryGatewaySnapshot(...args);
    }

    /** Forwards to readModel.buildVirtualDeviceReadModels. */
    public buildVirtualDeviceReadModels(
        ...args: Parameters<typeof readModel.buildVirtualDeviceReadModels>
    ) {
        return readModel.buildVirtualDeviceReadModels(...args);
    }

    /** Forwards to readModel.mergeReadModelIntoRow. */
    public mergeReadModelIntoRow<
        Row extends Parameters<typeof readModel.mergeReadModelIntoRow>[0]
    >(
        row: Row,
        model: Parameters<typeof readModel.mergeReadModelIntoRow>[1]
    ): Row {
        return readModel.mergeReadModelIntoRow(row, model);
    }

    /** The default read-model dependencies (readModel.defaultReadModelDeps). */
    public defaultReadModelDeps() {
        return readModel.defaultReadModelDeps;
    }

    /** Forwards to repository.getVirtualDevice. */
    public getVirtualDevice(
        ...args: Parameters<typeof repository.getVirtualDevice>
    ) {
        return repository.getVirtualDevice(...args);
    }

    /** Forwards to repository.listVirtualDevices. */
    public listVirtualDevices(
        ...args: Parameters<typeof repository.listVirtualDevices>
    ) {
        return repository.listVirtualDevices(...args);
    }

    /** Forwards to historyRepository.readVirtualDeviceRoleHistory. */
    public readVirtualDeviceRoleHistory(
        ...args: Parameters<
            typeof historyRepository.readVirtualDeviceRoleHistory
        >
    ) {
        return historyRepository.readVirtualDeviceRoleHistory(...args);
    }

    /** Forwards to consumptionWindow.readVirtualConsumptionWindowsKWh. */
    public readVirtualConsumptionWindowsKWh(
        ...args: Parameters<
            typeof consumptionWindow.readVirtualConsumptionWindowsKWh
        >
    ) {
        return consumptionWindow.readVirtualConsumptionWindowsKWh(...args);
    }

    /** Forwards to roleProjection.resolveRoleProjection. */
    public resolveRoleProjection(
        ...args: Parameters<typeof roleProjection.resolveRoleProjection>
    ) {
        return roleProjection.resolveRoleProjection(...args);
    }

    /** Forwards to roleProjection.projectRoleScalar. */
    public projectRoleScalar(
        ...args: Parameters<typeof roleProjection.projectRoleScalar>
    ) {
        return roleProjection.projectRoleScalar(...args);
    }

    /** Forwards to energySources.virtualEnergyCounterValueKWh. */
    public virtualEnergyCounterValueKWh(
        ...args: Parameters<typeof energySources.virtualEnergyCounterValueKWh>
    ) {
        return energySources.virtualEnergyCounterValueKWh(...args);
    }

    /** Forwards to energySources.loadVirtualEnergySources. */
    public loadVirtualEnergySources(
        ...args: Parameters<typeof energySources.loadVirtualEnergySources>
    ) {
        return energySources.loadVirtualEnergySources(...args);
    }

    /** Forwards to energySources.loadVirtualEnergyHistorySources. */
    public loadVirtualEnergyHistorySources(
        ...args: Parameters<
            typeof energySources.loadVirtualEnergyHistorySources
        >
    ) {
        return energySources.loadVirtualEnergyHistorySources(...args);
    }

    /** Forwards to energySources.loadVirtualRoleSources. */
    public loadVirtualRoleSources(
        ...args: Parameters<typeof energySources.loadVirtualRoleSources>
    ) {
        return energySources.loadVirtualRoleSources(...args);
    }

    /** Forwards to sourceAccessPolicy.filterReadableVirtualSourceMap. */
    public filterReadableVirtualSourceMap<
        T extends SourceOf<
            typeof sourceAccessPolicy.filterReadableVirtualSourceMap
        >
    >(
        sender: Parameters<
            typeof sourceAccessPolicy.filterReadableVirtualSourceMap
        >[0],
        sources: ReadonlyMap<number, readonly T[]>,
        window?: Parameters<
            typeof sourceAccessPolicy.filterReadableVirtualSourceMap
        >[2]
    ) {
        return sourceAccessPolicy.filterReadableVirtualSourceMap(
            sender,
            sources,
            window
        );
    }

    /** Forwards to sourceAccessPolicy.filterReadableVirtualDeviceIds. */
    public filterReadableVirtualDeviceIds(
        ...args: Parameters<
            typeof sourceAccessPolicy.filterReadableVirtualDeviceIds
        >
    ) {
        return sourceAccessPolicy.filterReadableVirtualDeviceIds(...args);
    }

    /** Forwards to connectorSourceAdapters.connectorPoints. */
    public connectorPoints(
        ...args: Parameters<typeof connectorSourceAdapters.connectorPoints>
    ) {
        return connectorSourceAdapters.connectorPoints(...args);
    }

    /** Forwards to profileRepository.getProfileById. */
    public getProfileById(
        ...args: Parameters<typeof profileRepository.getProfileById>
    ) {
        return profileRepository.getProfileById(...args);
    }

    /** Forwards to logicalEnergy.queryLogicalChannelEnergyTotals. */
    public queryLogicalChannelEnergyTotals(
        ...args: Parameters<
            typeof logicalEnergy.queryLogicalChannelEnergyTotals
        >
    ) {
        return logicalEnergy.queryLogicalChannelEnergyTotals(...args);
    }

    /** Forwards to logicalEnergy.queryLogicalChannelEnergyByBucket. */
    public queryLogicalChannelEnergyByBucket(
        ...args: Parameters<
            typeof logicalEnergy.queryLogicalChannelEnergyByBucket
        >
    ) {
        return logicalEnergy.queryLogicalChannelEnergyByBucket(...args);
    }
}
