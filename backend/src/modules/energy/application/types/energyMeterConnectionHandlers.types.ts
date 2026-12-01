import type {EnergyMeterConnection} from '@contracts/energy';
import type {SaveMeterConnectionDbParams} from './energyMeterConnectionRepository.types';

export interface MeterConnectionSender {
    getOrganizationId(): string | undefined;
}

// Repo seam wired by MeterConnectionRepository; the org list backs the cross-org check
export interface MeterConnectionRepoSeam {
    save: (params: SaveMeterConnectionDbParams) => Promise<number>;
    remove: (id: number, org: string) => Promise<boolean>;
    list: (org: string) => Promise<EnergyMeterConnection[]>;
}

export interface MeterConnectionHandlerDeps {
    sender: MeterConnectionSender;
    repo: MeterConnectionRepoSeam;
    // Logical meter ids in the caller's org; an edge's meterId must be one of these
    listOrgMeterIds: (org: string) => Promise<number[]>;
}
