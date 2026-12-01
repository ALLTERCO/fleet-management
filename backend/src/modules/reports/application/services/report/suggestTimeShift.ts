// Glue that asks the question "given this period's hourly load + grid carbon
// curve, what's the single best shift?". Returns null when nothing useful
// can be proposed (no data, no spread, no consumption in the worst hour).

import {Injectable} from '@nestjs/common';

import {HOURS_PER_DAY} from '../../../../../platform/shared/utils/timeUnits';
import {GetHourlyCarbonProvider} from '../../../../energy/application/services/report/getHourlyCarbonProvider';
import {planTimeShift} from '../../utils/report/timeShiftRecommendation';
import {HourlyProfileRepo} from './hourlyProfileRepo';

import type {HourlyCarbonPoint} from '../../../../energy/public/types/energy.carbon.types';
import type {TimeShiftPlan} from '../../utils/report/timeShiftRecommendation';

export interface TimeShiftSuggestionInput {
    readonly deviceIds: readonly number[];
    readonly from: Date;
    readonly to: Date;
    readonly factorGPerKWh: number;
    readonly maxShiftableKWh: number;
    readonly hourlyConsumptionKWh?: readonly number[];
    readonly carbon: {
        readonly zoneCode: string;
        readonly apiKey: string;
        readonly apiUrl: string;
        readonly timeoutMs: number;
    };
}

interface IntensityCurve {
    readonly curve: number[];
    /** True when no real-time points returned — every hour was flat-filled. */
    readonly degraded: boolean;
}

function foldByHourOfDay(
    points: readonly HourlyCarbonPoint[],
    fallbackGPerKWh: number
): number[] {
    const sums = new Array(HOURS_PER_DAY).fill(0);
    const counts = new Array(HOURS_PER_DAY).fill(0);
    for (const point of points) {
        const hour = new Date(point.hour).getUTCHours();
        if (hour >= 0 && hour < HOURS_PER_DAY) {
            sums[hour] += point.gPerKWh;
            counts[hour] += 1;
        }
    }
    return sums.map((sum, hour) =>
        counts[hour] > 0 ? sum / counts[hour] : fallbackGPerKWh
    );
}

/** What the recommendations section and the report component call to propose one load shift. */
export interface TimeShiftSuggesterContract {
    suggestTimeShift(
        input: TimeShiftSuggestionInput
    ): Promise<TimeShiftPlan | null>;
}

@Injectable()
export class TimeShiftSuggester implements TimeShiftSuggesterContract {
    public constructor(
        private readonly hourlyProfiles: HourlyProfileRepo,
        private readonly carbonProviders: GetHourlyCarbonProvider
    ) {}

    private async loadIntensityCurve(
        input: TimeShiftSuggestionInput
    ): Promise<IntensityCurve> {
        const provider = this.carbonProviders.getHourlyCarbonProvider({
            apiKey: input.carbon.apiKey,
            url: input.carbon.apiUrl,
            timeoutMs: input.carbon.timeoutMs,
            factorGPerKWh: input.factorGPerKWh
        });
        const points = await provider.fetchHourly({
            zoneCode: input.carbon.zoneCode,
            start: input.from.toISOString(),
            end: input.to.toISOString()
        });
        return {
            curve: foldByHourOfDay(points, input.factorGPerKWh),
            degraded: points.length === 0
        };
    }

    async suggestTimeShift(
        input: TimeShiftSuggestionInput
    ): Promise<TimeShiftPlan | null> {
        if (input.maxShiftableKWh <= 0) return null;
        const consumedKWh =
            input.hourlyConsumptionKWh ??
            (
                await this.hourlyProfiles.fetchHourlyProfile({
                    deviceIds: input.deviceIds,
                    from: input.from,
                    to: input.to
                })
            ).consumedKWh;
        const intensity = await this.loadIntensityCurve(input);
        return planTimeShift({
            hourlyConsumptionKWh: consumedKWh,
            hourlyIntensityGPerKWh: intensity.curve,
            maxShiftableKWh: input.maxShiftableKWh,
            carbonDegraded: intensity.degraded
        });
    }
}
