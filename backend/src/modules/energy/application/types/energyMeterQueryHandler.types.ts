import type {EnergyLogicalMeter} from '@contracts/energy';
import type {EnergyRepository} from '../../adapters/repositories/energyRepository';

export interface MeterQueryDeps {
    repo: Pick<
        EnergyRepository,
        | 'queryEnergy15minByChannel'
        | 'queryEmIncompleteRanges'
        | 'queryEmTrackedChannels'
        | 'resolveDevices'
        | 'resolveExternalIds'
        | 'resolveScopeShellyIDs'
    >;
    listMeters: (org: string) => Promise<EnergyLogicalMeter[]>;
}
