import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/index.js';

import {EnergyDashboardCarbon} from '../../../public/ports/energy.dashboardCarbon.port.js';
import {dashboardOverride} from '../../utils/energyCarbonResolver.util';

import type {CarbonEmissionsScope, CarbonPriceSpec} from '@contracts/carbon.js';
import type {CarbonRepository} from '../../../adapters/repositories/carbonRepository.js';
import type {ResolvedEmissionFactor} from '../../types/energyCarbonAccounting.types.js';
import type {CarbonResolutionRequest} from '../../types/energyCarbonResolver.types';

interface CarbonResolution {
    factor: ResolvedEmissionFactor | null;
    price: Required<CarbonPriceSpec> | null;
    budgetKg: number | null;
}

interface CarbonResolverDeps {
    fetchDashboardOverrides?: EnergyDashboardCarbon['loadDashboardOverrides'];
    deploymentFactorGPerKWh?: number;
}

/** What CarbonResolver offers its takers. */
interface CarbonResolverContract
    extends Pick<CarbonResolver, 'resolveCarbonAccounting'> {}

@Injectable()
export class CarbonResolver implements CarbonResolverContract {
    public constructor(
        private readonly dashboardCarbon: EnergyDashboardCarbon
    ) {}

    public async resolveCarbonAccounting(
        repo: CarbonRepository,
        request: CarbonResolutionRequest,
        deps: CarbonResolverDeps = {}
    ): Promise<CarbonResolution> {
        const overrides = await this.dashboardCarbon.loadDashboardOverrides(
            request.dashboardId,
            request.orgId
        );
        const dashboardFactor = dashboardOverride(request, overrides);
        const factor =
            dashboardFactor ??
            (await this.storedOrDefault(repo, request, deps));
        const price =
            factor && request.includeCarbonPrice
                ? await repo.resolvePrice(request.orgId, {
                      scope: factor.emissionsScope,
                      from: request.from,
                      to: request.to,
                      priceType: request.carbonPriceType
                  })
                : null;
        return {factor, price, budgetKg: overrides.budgetKg};
    }

    private async storedOrDefault(
        repo: CarbonRepository,
        request: CarbonResolutionRequest,
        deps: CarbonResolverDeps
    ): Promise<ResolvedEmissionFactor | null> {
        const stored = await repo.resolveFactor(request.orgId, {
            commodity: request.commodity,
            billedUnit: request.billedUnit,
            region: request.region,
            accountingBasis: request.accountingBasis,
            emissionsScope:
                request.emissionsScope ??
                (request.accountingBasis === 'direct' ? undefined : 'scope2'),
            from: request.from,
            to: request.to
        });
        return stored
            ? {
                  id: stored.id,
                  factorKgPerUnit: stored.factorKgPerUnit,
                  source: 'factor_store' as const,
                  sourceReference: stored.sourceReference,
                  revision: stored.revision,
                  accountingBasis: stored.accountingBasis,
                  emissionsScope: stored.emissionsScope
              }
            : CarbonResolver.deploymentDefault(
                  request,
                  deps.deploymentFactorGPerKWh
              );
    }

    private static deploymentDefault(
        request: CarbonResolutionRequest,
        factorGPerKWh = tuning.energy.emissionFactorLbmGPerKWh
    ): ResolvedEmissionFactor | null {
        if (
            request.commodity !== 'electricity' ||
            request.billedUnit !== 'kWh' ||
            request.accountingBasis !== 'location_based'
        ) {
            return null;
        }
        return {
            id: null,
            factorKgPerUnit: factorGPerKWh / 1000,
            source: 'deployment_default',
            sourceReference: 'deployment:energy.emissionFactorLbmGPerKWh',
            revision: null,
            accountingBasis: 'location_based',
            emissionsScope: 'scope2' as CarbonEmissionsScope
        };
    }
}
