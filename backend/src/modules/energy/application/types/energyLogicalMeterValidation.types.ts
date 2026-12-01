import {type EnergyLogicalMeterPoint} from '@contracts/energy';

export interface MeterReferenceChecks {
    canAccessDevice: (deviceId: number) => Promise<boolean>;
    isOrgMeter: (meterId: number) => boolean;
    isOrgKind: (kindId: string) => Promise<boolean>;
    isOrgEnergySource: (sourceId: string) => Promise<boolean>;
    isOrgGroup: (groupId: number) => Promise<boolean>;
    isOrgLocation: (locationId: number) => Promise<boolean>;
    // Id of another org meter already holding this exact point, or null.
    pointOwner: (point: EnergyLogicalMeterPoint) => number | null;
}
