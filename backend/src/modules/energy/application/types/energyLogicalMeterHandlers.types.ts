import type {EnergyLogicalMeter} from '@contracts/energy';
import type {DeviceAccessSender} from './energyDeviceAccessFilter.types';
import type {SaveLogicalMeterDbParams} from './energyLogicalMeterRepository.types';

export interface LogicalMeterSender extends DeviceAccessSender {
    getOrganizationId(): string | undefined;
}

// Repo seam wired by LogicalMeterRepository; tests pass a recording fake
export interface LogicalMeterRepoSeam {
    save: (params: SaveLogicalMeterDbParams) => Promise<number>;
    remove: (id: number, org: string) => Promise<boolean>;
    list: (
        org: string,
        groupId?: number,
        locationId?: number
    ) => Promise<EnergyLogicalMeter[]>;
}

export interface LogicalMeterHandlerDeps {
    sender: LogicalMeterSender;
    repo: LogicalMeterRepoSeam;
    // True when the kind is a built-in or owned by this org (loadKind seam).
    kindExists: (org: string, kindId: string) => Promise<boolean>;
    // True for a built-in or organization-owned source registry id.
    energySourceExists: (org: string, sourceId: string) => Promise<boolean>;
    // True when the group/location id belongs to the caller's org.
    groupExists: (org: string, groupId: number) => Promise<boolean>;
    locationExists: (org: string, locationId: number) => Promise<boolean>;
}
