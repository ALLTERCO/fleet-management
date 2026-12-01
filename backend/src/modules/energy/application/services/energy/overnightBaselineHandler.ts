// The estate's learned night draw as one number, so templates need not sum 168 cells

import {
    ENERGY_OVERNIGHT_BASELINE_DEFAULT_END,
    ENERGY_OVERNIGHT_BASELINE_DEFAULT_START,
    type EnergyOvernightBaselineParams,
    type EnergyOvernightBaselineResponse
} from '@contracts/energy';
import {Injectable} from '@nestjs/common';
// Direct from leaf — the config/index.ts barrel drags plugin init into tests.
import {tuning} from '@platform/config/tuning';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    isAllDayWindow,
    isOvernightWindow
} from '@platform/rpc/utils/timeWindow';
import {
    dateInZone,
    type LocalDate
} from '@platform/shared/services/localTimeInZone';
import {getLogger} from '@platform/shared/services/logging/logger';
import {localTimeToUtc} from '@platform/shared/services/reportPeriod';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';

import {accessibleShellyIds} from '../../utils/energyDeviceAccessFilter.util';
import {
    emptyResponse,
    judgeMeter,
    measuredKw,
    minutesOrThrow,
    nightWindow,
    POWER_PHASE_TAG,
    POWER_TOTAL_TAG,
    powerMeters,
    roundTo,
    WATTS_PER_KW
} from '../../utils/energyOvernightBaselineHandler.util';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {
    OvernightBaselineDeps,
    OvernightBaselineSender
} from '../../types/energyOvernightBaselineHandler.types';
import type {NightWindow} from '../../types/energyOvernightBaselineHandlerEnergy.types';

const DEFAULT_MIN_WEEKS = 3;
const PER_METER_TIMEOUT_MS = 60_000;

// EnergyRepository routes on this string: 15 minutes or more reads the rollup, else raw
const ROLLUP_BUCKET = '15 minutes';
const RAW_BUCKET = '5 minutes';
const ROLLUP_BUCKET_MINUTES = 15;

function priorLocalDay(date: LocalDate): LocalDate {
    const prior = new Date(Date.UTC(date.year, date.month - 1, date.day - 1));
    return {
        year: prior.getUTCFullYear(),
        month: prior.getUTCMonth() + 1,
        day: prior.getUTCDate()
    };
}

// A window wrapping midnight (or all-day) started the local day before the one it ends on
function lastCompletedNight(
    now: Date,
    timeZone: string,
    window: NightWindow
): {from: Date; to: Date} {
    let endDay = dateInZone(now, timeZone);
    let to = localTimeToUtc(endDay, window.endMinutes, timeZone);
    if (to.getTime() > now.getTime()) {
        endDay = priorLocalDay(endDay);
        to = localTimeToUtc(endDay, window.endMinutes, timeZone);
    }
    const startsDayBefore =
        isOvernightWindow(window.startMinutes, window.endMinutes) ||
        isAllDayWindow(window.startMinutes, window.endMinutes);
    const startDay = startsDayBefore ? priorLocalDay(endDay) : endDay;
    return {from: localTimeToUtc(startDay, window.startMinutes, timeZone), to};
}

/** What OvernightBaselineHandler offers its takers. */
interface OvernightBaselineHandlerContract
    extends Pick<OvernightBaselineHandler, 'handleEnergyOvernightBaseline'> {}

@Injectable()
export class OvernightBaselineHandler
    implements OvernightBaselineHandlerContract
{
    private readonly logger = getLogger('overnightBaseline');

    async handleEnergyOvernightBaseline(
        params: EnergyOvernightBaselineParams,
        sender: OvernightBaselineSender,
        repo: EnergyRepository,
        deps: OvernightBaselineDeps
    ): Promise<EnergyOvernightBaselineResponse> {
        const organizationId = requireOrganizationId(sender, params);
        const start =
            params.nightStart ?? ENERGY_OVERNIGHT_BASELINE_DEFAULT_START;
        const end = params.nightEnd ?? ENERGY_OVERNIGHT_BASELINE_DEFAULT_END;
        const window = nightWindow(
            minutesOrThrow(start, 'nightStart'),
            minutesOrThrow(end, 'nightEnd')
        );
        const minWeeks = params.minWeeks ?? DEFAULT_MIN_WEEKS;
        const timeZone = await deps.organizationTimeZone(organizationId);

        const scoped = await repo.resolveScopeShellyIDs({
            orgId: organizationId,
            scopeKind: params.locationId === undefined ? 'fleet' : 'location',
            scopeId: params.locationId ?? null
        });
        const allowed = await accessibleShellyIds(scoped, sender);
        const readable = scoped.filter((shellyID) => allowed.has(shellyID));
        if (readable.length === 0) {
            return emptyResponse(timeZone, start, end);
        }

        const {internalIds, idMap} = await repo.resolveDevices(readable);
        const meters = powerMeters(
            await repo.listMeasurementPointHistory(internalIds),
            idMap
        );
        if (meters.length === 0) {
            return emptyResponse(timeZone, start, end);
        }

        // The function takes one device; bounded so a big estate opens no connection per meter
        const settled = await runBoundedParallel({
            tasks: meters,
            run: (deviceId) =>
                deps.fetchBaseline({
                    organizationId,
                    deviceId,
                    channel: 0,
                    tag: POWER_PHASE_TAG,
                    minWeeks
                }),
            concurrency: tuning.energy.queryConcurrency,
            perTaskTimeoutMs: PER_METER_TIMEOUT_MS,
            label: 'energy-overnight-baseline',
            failFast: true
        });
        const verdicts = settled.map((result) =>
            result.status === 'fulfilled'
                ? judgeMeter(result.value, window)
                : {ready: false, meanWatts: null, weeksObserved: 0}
        );

        const ready = verdicts.filter((verdict) => verdict.ready);
        const allReady = ready.length === meters.length;
        const baselineKw = allReady
            ? roundTo(
                  ready.reduce(
                      (sum, verdict) => sum + (verdict.meanWatts ?? 0),
                      0
                  ) / WATTS_PER_KW,
                  3
              )
            : null;
        const weeksObserved =
            ready.length === 0
                ? 0
                : Math.min(...ready.map((verdict) => verdict.weeksObserved));

        const night = lastCompletedNight(
            deps.now?.() ?? new Date(),
            timeZone,
            window
        );
        const measured = measuredKw(
            await repo.queryDevicePowerAvg({
                internalIds: meters,
                from: night.from,
                to: night.to,
                bucket:
                    window.spanMinutes >= ROLLUP_BUCKET_MINUTES
                        ? ROLLUP_BUCKET
                        : RAW_BUCKET,
                phaseTag: POWER_PHASE_TAG,
                totalTag: POWER_TOTAL_TAG
            })
        );
        const lastNightKw = measured === null ? null : roundTo(measured, 3);
        const deviationPct =
            baselineKw !== null && baselineKw !== 0 && lastNightKw !== null
                ? roundTo(((lastNightKw - baselineKw) / baselineKw) * 100, 2)
                : null;

        this.logger.debug('%O', {
            method: 'Energy.OvernightBaseline',
            organizationId,
            locationId: params.locationId ?? null,
            timeZone,
            metersConsidered: meters.length,
            metersReady: ready.length,
            nightFrom: night.from.toISOString(),
            nightTo: night.to.toISOString()
        });

        return {
            status: allReady ? 'ready' : 'learning',
            timeZone,
            window: {start, end},
            metersConsidered: meters.length,
            metersReady: ready.length,
            weeksObserved,
            baselineKw,
            lastNightKw,
            deviationPct
        };
    }
}
