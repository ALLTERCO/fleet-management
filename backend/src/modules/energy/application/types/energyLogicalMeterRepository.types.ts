import type {
    EnergyLogicalMeterPoint,
    EnergyVirtualFormula
} from '@contracts/energy';

export interface SaveLogicalMeterDbParams {
    /** null = create, else update that meter within the org. */
    id: number | null;
    org: string;
    name: string;
    utilityType: string;
    role: string;
    kindId: string | null;
    energySource: string | null;
    phaseMode: string;
    aggregationMode: string;
    parentMeterId: number | null;
    groupId: number | null;
    locationId: number | null;
    costCenter: string | null;
    virtualFormula: EnergyVirtualFormula | null;
    points: EnergyLogicalMeterPoint[];
}
