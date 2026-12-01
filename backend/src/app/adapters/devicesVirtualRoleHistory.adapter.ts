import * as historyRepository from '../../modules/virtual-devices/adapters/repositories/virtualDevice/historyRepository';
import * as energySources from '../../modules/virtual-devices/application/services/virtualDevice/energySources';
import * as sourceAccessPolicy from '../../modules/virtual-devices/application/services/virtualDevice/sourceAccessPolicy';

import type {DevicesVirtualRoleHistory} from '../../modules/devices/public/ports/devices.virtualRoleHistory.port';
import type {
    DevicesVirtualRoleHistoryInput,
    DevicesVirtualRoleHistoryResult,
    DevicesVirtualRoleSource,
    DevicesVirtualSourceAttributed,
    DevicesVirtualSourceOrganization,
    DevicesVirtualSourceSender
} from '../../modules/devices/public/types/devices.virtualRoleHistory.types';

/** devices' virtual role history port over virtual-devices' history reads. */
export class DevicesVirtualRoleHistoryAdapter
    implements DevicesVirtualRoleHistory
{
    public loadVirtualRoleHistorySources(
        organizationId: DevicesVirtualSourceOrganization,
        virtualDeviceListIds: readonly number[]
    ): Promise<Map<number, DevicesVirtualRoleSource[]>> {
        return energySources.loadVirtualRoleHistorySources(
            organizationId,
            virtualDeviceListIds
        );
    }

    public readVirtualDeviceRoleHistory(
        organizationId: string,
        input: DevicesVirtualRoleHistoryInput
    ): Promise<DevicesVirtualRoleHistoryResult> {
        return historyRepository.readVirtualDeviceRoleHistory(
            organizationId,
            input
        );
    }

    public filterReadableVirtualSourceMap<
        T extends DevicesVirtualSourceAttributed
    >(
        sender: DevicesVirtualSourceSender,
        sources: ReadonlyMap<number, readonly T[]>,
        window?: {from: Date | string; to: Date | string}
    ): Promise<Map<number, T[]>> {
        return sourceAccessPolicy.filterReadableVirtualSourceMap(
            sender,
            sources,
            window
        );
    }
}
