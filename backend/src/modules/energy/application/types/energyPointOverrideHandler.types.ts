import type {EnergyClassificationRow} from '@contracts/energy';

// Repo seam: upserts fm.energy_classification, re-seeds override rows; tests pass a fake
export interface PointOverrideRepoSeam {
    upsertClassification: (params: {
        device: number;
        componentKey: string;
        tag: EnergyClassificationRow['tag'];
        domain: EnergyClassificationRow['domain'];
        channel: number;
        who: string | null;
    }) => Promise<void>;
    refreshDeviceOverrides: (deviceId: number) => Promise<void>;
}
