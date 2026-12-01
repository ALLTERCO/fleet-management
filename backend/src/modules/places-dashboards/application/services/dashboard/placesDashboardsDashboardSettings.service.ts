import {
    DASHBOARD_GET_SETTINGS_PARAMS_SCHEMA,
    DASHBOARD_SET_SETTINGS_PARAMS_SCHEMA,
    type PvMeterRef,
    type TariffMode,
    type TariffWindow
} from '@contracts/dashboard';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {stripIgnoredTariffFields} from '../../utils/dashboard/tariffStripping';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {pvRefsOverlap, pvRefsSelfOverlap} from '../ports/pvRefs.slot';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';
import {rowToSettings} from './rowTransform';
import {validateTariffSettings} from './tariffValidation';

import type {Caller} from '@platform/rpc/Caller';

// A meter cannot be both grid and generation; whole-device and channel refs also overlap
function assertPvRefsDisjoint(
    gridRefs?: PvMeterRef[] | null,
    generationRefs?: PvMeterRef[] | null
): void {
    assertPvRefsNoSelfOverlap(gridRefs, 'grid');
    assertPvRefsNoSelfOverlap(generationRefs, 'generation');
    if (!gridRefs?.length || !generationRefs?.length) return;
    const clash = pvRefsOverlap(gridRefs, generationRefs);
    if (clash) {
        throw new DomainError('ValidationFailed', {
            message: `PV meter ${clash.device} cannot be both grid and generation`
        });
    }
}

// Whole-device plus channel refs (or dups) double-count energy; reject for raw RPC callers
function assertPvRefsNoSelfOverlap(
    refs: PvMeterRef[] | null | undefined,
    role: string
): void {
    if (!refs?.length) return;
    const dup = pvRefsSelfOverlap(refs);
    if (dup) {
        throw new DomainError('ValidationFailed', {
            message: `PV ${role} meter ${dup.device} is listed more than once`
        });
    }
}

/** What PlacesDashboardsDashboardSettingsService offers its takers. */
interface PlacesDashboardsDashboardSettingsServiceContract
    extends Pick<
        PlacesDashboardsDashboardSettingsService,
        'getSettings' | 'setSettings'
    > {}

@Injectable()
export class PlacesDashboardsDashboardSettingsService
    implements PlacesDashboardsDashboardSettingsServiceContract
{
    public constructor(
        private readonly access: PlacesDashboardsDashboardAccessService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    public async getSettings(rawParams: unknown, sender: Caller) {
        const {dashboardId} = validateOrThrow<{dashboardId: number}>(
            rawParams,
            DASHBOARD_GET_SETTINGS_PARAMS_SCHEMA
        );
        await this.access.assertOwnedBySenderOrg(dashboardId, sender);

        const res = await callMethod('ui.fn_dashboard_settings_fetch', {
            p_dashboard_id: dashboardId
        });

        const settings = res?.rows?.[0];
        if (!settings) {
            return {dashboardId, ...rowToSettings(null)};
        }

        // Same transform as dashboard.Get so the two paths never drift.
        return {dashboardId, ...rowToSettings(settings)};
    }

    public async setSettings(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<{
            dashboardId: number;
            tariff?: number;
            currency?: string;
            defaultRange?: string;
            refreshInterval?: number;
            enabledMetrics?: string[];
            chartSettings?: Record<string, unknown>;
            tariffMode?: TariffMode;
            dayRate?: number | null;
            nightRate?: number | null;
            dayStart?: string;
            dayEnd?: string;
            tariffTimezone?: string | null;
            tariffWindows?: TariffWindow[] | null;
            tariffWeekendOverride?: TariffWindow[] | null;
            tariffHolidays?: string[] | null;
            emissionFactorGPerKWh?: number | null;
            emissionFactorMbmGPerKWh?: number | null;
            co2BudgetKg?: number | null;
            tariffId?: number | null;
            peakDeviceIds?: string[] | null;
            pvMode?: 'parallel' | 'backup' | 'balcony' | null;
            pvGridRefs?: PvMeterRef[] | null;
            pvGenerationRefs?: PvMeterRef[] | null;
        }>(rawParams, DASHBOARD_SET_SETTINGS_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(params.dashboardId, sender);
        const orgId = requireOrganizationId(sender);

        this.assertTariffSettings(params);
        const stripped = stripIgnoredTariffFields({
            tariffMode: params.tariffMode ?? 'single',
            tariffWindows: params.tariffWindows,
            tariffWeekendOverride: params.tariffWeekendOverride,
            tariffHolidays: params.tariffHolidays
        });

        await callMethod('ui.fn_dashboard_settings_update', {
            p_dashboard_id: params.dashboardId,
            p_tariff: params.tariff ?? null,
            p_currency: params.currency ?? null,
            p_default_range: params.defaultRange ?? null,
            p_refresh_interval: params.refreshInterval ?? null,
            p_enabled_metrics: params.enabledMetrics
                ? JSON.stringify(params.enabledMetrics)
                : null,
            p_chart_settings: params.chartSettings
                ? JSON.stringify(params.chartSettings)
                : null,
            p_tariff_mode: params.tariffMode ?? null,
            p_day_rate: params.dayRate ?? null,
            p_night_rate: params.nightRate ?? null,
            p_day_start: params.dayStart ?? null,
            p_day_end: params.dayEnd ?? null,
            p_tariff_timezone: params.tariffTimezone ?? null,
            p_tariff_windows: stripped.tariffWindows
                ? JSON.stringify(stripped.tariffWindows)
                : null,
            p_tariff_weekend_override: stripped.tariffWeekendOverride
                ? JSON.stringify(stripped.tariffWeekendOverride)
                : null,
            p_tariff_holidays: stripped.tariffHolidays
                ? JSON.stringify(stripped.tariffHolidays)
                : null,
            p_emission_factor_g_per_kwh: params.emissionFactorGPerKWh ?? null,
            p_emission_factor_mbm_g_per_kwh:
                params.emissionFactorMbmGPerKWh ?? null,
            p_co2_budget_kg: params.co2BudgetKg ?? null
        });

        if (params.tariffId !== undefined) {
            await callMethod('ui.fn_dashboard_settings_set_tariff_id', {
                p_dashboard_id: params.dashboardId,
                p_tariff_id: params.tariffId ?? null
            });
        }

        if (params.peakDeviceIds !== undefined) {
            await callMethod('ui.fn_dashboard_settings_set_peak_devices', {
                p_dashboard_id: params.dashboardId,
                p_peak_device_ids: params.peakDeviceIds
                    ? JSON.stringify(params.peakDeviceIds)
                    : null
            });
        }

        if (params.pvMode !== undefined) {
            // A mode-only write (refs omitted) must not clobber the stored fallback refs
            const refsProvided =
                params.pvGridRefs !== undefined ||
                params.pvGenerationRefs !== undefined;
            if (refsProvided) {
                assertPvRefsDisjoint(
                    params.pvGridRefs,
                    params.pvGenerationRefs
                );
                await callMethod('ui.fn_dashboard_settings_set_pv', {
                    p_dashboard_id: params.dashboardId,
                    p_pv_mode: params.pvMode ?? null,
                    p_pv_grid_refs: params.pvGridRefs
                        ? JSON.stringify(params.pvGridRefs)
                        : null,
                    p_pv_generation_refs: params.pvGenerationRefs
                        ? JSON.stringify(params.pvGenerationRefs)
                        : null
                });
            } else {
                await callMethod('ui.fn_dashboard_settings_set_pv_mode', {
                    p_dashboard_id: params.dashboardId,
                    p_pv_mode: params.pvMode ?? null
                });
            }
        }

        this.events.emitDashboardSettingsChanged(params.dashboardId, orgId);
        return {success: true, dashboardId: params.dashboardId};
    }

    private assertTariffSettings(params: {
        tariffMode?: TariffMode;
        tariffTimezone?: string | null;
        tariffWindows?: TariffWindow[] | null;
        tariffWeekendOverride?: TariffWindow[] | null;
    }): void {
        const failure = validateTariffSettings({
            tariffMode: params.tariffMode ?? 'single',
            tariffTimezone: params.tariffTimezone ?? null,
            tariffWindows: params.tariffWindows ?? null,
            tariffWeekendOverride: params.tariffWeekendOverride ?? null
        });
        if (!failure) return;
        const message = failure.field
            ? `${failure.error} at ${failure.field}`
            : failure.error;
        throw RpcError.InvalidParams(message);
    }
}
