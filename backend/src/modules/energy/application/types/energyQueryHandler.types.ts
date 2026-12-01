import type {EnergyQueryParams} from '@contracts/energy';
import type {EnergyRepository} from '../../adapters/repositories/energyRepository';

// Scope/device selector shared by Energy.* methods so live reads reuse the same authz
export type ScopeSelector = Pick<EnergyQueryParams, 'scope' | 'devices'>;

type ResolvedScopeDevices = Awaited<
    ReturnType<EnergyRepository['resolveDevices']>
>;

// The repository members resolveScope calls; the fleet lookup may be sync or a Promise
export type ScopeSource = Pick<
    EnergyRepository,
    'resolveScopeShellyIDs' | 'resolveGroupDevices' | 'resolveDevices'
> & {
    resolveFleetDevices(): ResolvedScopeDevices | Promise<ResolvedScopeDevices>;
};
