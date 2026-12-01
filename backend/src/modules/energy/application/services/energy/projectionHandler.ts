/** Reads whole days through the normal Energy.Query path (same scope, authz, scaling) */

import {
    ENERGY_PROJECTION_PARAMS_SCHEMA,
    type EnergyProjectionParams,
    type EnergyProjectionResponse,
    type EnergyQueryParams
} from '@contracts/energy';
import {Injectable} from '@nestjs/common';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {projectionRange, projectPeriodTotal} from '../ports/reportPricing.slot';
import {QueryHandler} from './queryHandler';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';

// Whole days are what the projector paces from; consumed active energy is the total
const PROJECTION_TAG = 'total_act_energy';
const PROJECTION_BUCKET = '1 day';

/** Nothing observed is not a pace of zero — see the guard below. */
const NOTHING_TO_PROJECT: Omit<
    EnergyProjectionResponse,
    'incompleteRanges' | 'incompleteRangeCount'
> = {
    projectedKWh: 0,
    projectedCost: 0,
    confidenceBand: null,
    range: null,
    extrapolated: false,
    observedDays: 0,
    observedKWh: 0
};

/** What ProjectionHandler offers its takers. */
interface ProjectionHandlerContract
    extends Pick<ProjectionHandler, 'handleEnergyProjection'> {}

@Injectable()
export class ProjectionHandler implements ProjectionHandlerContract {
    public constructor(private readonly queryHandler: QueryHandler) {}

    public async handleEnergyProjection(
        params: unknown,
        sender: SenderCapabilities,
        repo: EnergyRepository,
        now: Date = new Date()
    ): Promise<EnergyProjectionResponse> {
        const validated = validateOrThrow<EnergyProjectionParams>(
            params,
            ENERGY_PROJECTION_PARAMS_SCHEMA
        );
        if (validated.scope !== undefined && validated.devices !== undefined) {
            throw DomainError.invalidParams(
                'scope and devices are mutually exclusive'
            );
        }
        const from = new Date(validated.from);
        const to = new Date(validated.to);
        if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
            throw DomainError.invalidParams(
                'from and to must be ISO-8601 timestamps'
            );
        }
        if (to.getTime() <= from.getTime()) {
            throw DomainError.invalidParams('to must be after from');
        }

        // Only past buckets; asking for future ones would fill the period with quiet days
        const observedTo = new Date(Math.min(to.getTime(), now.getTime()));
        if (observedTo.getTime() <= from.getTime()) {
            return {
                ...NOTHING_TO_PROJECT,
                incompleteRanges: [],
                incompleteRangeCount: 0
            };
        }

        const query: EnergyQueryParams = {
            from: from.toISOString(),
            to: observedTo.toISOString(),
            tags: [PROJECTION_TAG],
            bucket: PROJECTION_BUCKET,
            perDevice: false,
            ...(validated.scope !== undefined ? {scope: validated.scope} : {}),
            ...(validated.devices !== undefined
                ? {devices: validated.devices}
                : {}),
            ...(validated.commodity !== undefined
                ? {commodity: validated.commodity}
                : {}),
            ...(validated.electricalSource !== undefined
                ? {electricalSource: validated.electricalSource}
                : {})
        };
        const page = await this.queryHandler.handleEnergyQuery(
            query,
            sender,
            repo
        );
        const series = page.items.map((row) => ({
            date: row.bucket,
            consumption_kwh: row.value
        }));
        const observedKWh = series.reduce(
            (sum, r) => sum + r.consumption_kwh,
            0
        );
        const observedDays = new Set(
            page.items.map((row) => row.bucket.slice(0, 10))
        ).size;

        // No readings is not a zero pace; the fallback would scale it into a false confident band
        if (observedDays === 0) {
            return {
                ...NOTHING_TO_PROJECT,
                incompleteRanges: page.incompleteRanges,
                incompleteRangeCount: page.incompleteRangeCount
            };
        }

        const result = projectPeriodTotal({
            kwhSoFar: observedKWh,
            costSoFar: validated.costSoFar ?? 0,
            from,
            to,
            now,
            series,
            ...(validated.baselineKWhPerDay !== undefined
                ? {baselineKWhPerDay: validated.baselineKWhPerDay}
                : {})
        });

        return {
            projectedKWh: result.projectedKWh,
            projectedCost: result.projectedCost,
            confidenceBand: result.confidenceBand,
            range: projectionRange(result),
            extrapolated: result.extrapolated,
            observedDays,
            observedKWh,
            incompleteRanges: page.incompleteRanges,
            incompleteRangeCount: page.incompleteRangeCount
        };
    }
}
