/** fleetSummary.* — org-wide live energy summary, cached ~5s. */

import {Inject, Injectable, Optional} from '@nestjs/common';

import * as Observability from '../../../../../platform/observability/Observability';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    FLEET_SUMMARY_DESCRIBE,
    type FleetSummaryEnergy
} from '../../../../../types/api/fleetSummary';
import {FleetSummaryGetEnergyParamsDto} from '../../../../../types/api/fleetSummary.params.dto';
import {DevicesReportReadFacade} from '../../../../devices/public/facade/devices.reportRead.facade';
import {EnergyReportReadFacade} from '../../../../energy/public/facade/energy.reportRead.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {LiveDevice} from '../../../../devices/public/types/devices.device.types';
import type {EnergyRepository} from '../../../../energy/public/types/energy.reportRead.types';

const CACHE_TTL_MS = 5_000;

interface CacheEntry {
    value: FleetSummaryEnergy;
    expiresAt: number;
}

export const FLEET_SUMMARY_OPTIONS = Symbol('FLEET_SUMMARY_OPTIONS');

@Injectable()
export default class FleetSummaryComponent extends Component {
    static get describe(): DescribeOutput {
        return FLEET_SUMMARY_DESCRIBE;
    }

    readonly #cache = new Map<string, CacheEntry>();
    private readonly fleetSummaryLogger = getLogger('fleetSummary');

    // Test seam only: no module provides FLEET_SUMMARY_OPTIONS, so Nest passes undefined.
    constructor(
        private readonly energyRead: EnergyReportReadFacade,
        private readonly devicesRead: DevicesReportReadFacade,
        @Optional()
        @Inject(FLEET_SUMMARY_OPTIONS)
        private readonly opts?: {repoOverride?: EnergyRepository}
    ) {
        super('fleetSummary', {viewer_visible: true});
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.Expose('GetEnergy', {params: FleetSummaryGetEnergyParamsDto})
    @Component.NoAudit
    @Component.CrudPermission('dashboards', 'read')
    async getEnergy(
        p: FleetSummaryGetEnergyParamsDto,
        sender: Caller
    ): Promise<FleetSummaryEnergy> {
        const orgId = requireOrganizationId(sender, p);
        const unrestricted = sender.hasUnrestrictedDeviceRead();

        const now = Date.now();
        // Only an unrestricted caller sees the org-wide total, so only they may
        // read or write the shared per-org cache. A scope-restricted caller
        // bypasses it and aggregates over its own accessible subset (mirrors a
        // row-secured query skipping shared acceleration).
        if (unrestricted) {
            const cached = this.#cache.get(orgId);
            if (cached && cached.expiresAt > now) return cached.value;
        }

        const shellyIDs = await this.devicesRead.resolveScopeShellyIDs(
            orgId,
            'fleet',
            null
        );
        // Filter-then-aggregate: a restricted viewer sees a total over the
        // devices they may see; an unrestricted caller sees every org device.
        const visible = unrestricted
            ? shellyIDs
            : [...(await sender.filterAccessibleDevices(shellyIDs))];
        const devices = visible
            .map((s) => this.devicesRead.getDevice(s))
            .filter((d): d is NonNullable<typeof d> => d != null);
        const repo =
            this.opts?.repoOverride ??
            (await this.energyRead.defaultEnergyRepository());
        const liveLoadWatts = this.energyRead.sumLiveLoad(devices);
        const energyTodayWh = await this.sumEnergyTagToday(
            repo,
            devices,
            'total_act_energy'
        );
        const solarTodayWh = await this.sumEnergyTagToday(
            repo,
            devices,
            'total_act_ret_energy'
        );

        const value: FleetSummaryEnergy = {
            liveLoadWatts,
            energyTodayWh,
            solarTodayWh,
            asOf: new Date(now).toISOString()
        };
        if (unrestricted) {
            this.#cache.set(orgId, {value, expiresAt: now + CACHE_TTL_MS});
        }
        return value;
    }

    private async sumEnergyTagToday(
        repo: EnergyRepository,
        devices: readonly LiveDevice[],
        tag: 'total_act_energy' | 'total_act_ret_energy'
    ): Promise<number> {
        if (devices.length === 0) return 0;
        try {
            const {internalIds} = await repo.resolveDevices(
                devices.map((d) => d.shellyID)
            );
            if (internalIds.length === 0) return 0;
            // Read the existing 15-minute energy buckets for today and sum them.
            // Do not request or create a daily rollup here.
            const todayStart = new Date();
            todayStart.setUTCHours(0, 0, 0, 0);
            const rows = await repo.queryEnergyStats({
                internalIds,
                from: todayStart,
                to: new Date(),
                tags: [tag],
                bucket: '15 minutes',
                // Fleet total is AC-mains electricity; DC domains never mix in.
                commodity: 'electricity',
                electricalSource: 'ac_mains',
                perDevice: false
            });
            let wh = 0;
            for (const r of rows) wh += toNumber(r.agg_value);
            return wh;
        } catch (err) {
            // Keep the rest of the summary alive; surface the energy gap via a
            // metric + log rather than failing the whole org-wide read.
            Observability.incrementCounter('fleet_summary_energy_failures', 1);
            this.fleetSummaryLogger.warn(
                'fleet energy-today rollup read failed tag=%s',
                tag,
                {err}
            );
            return 0;
        }
    }
}

// ── helpers ───────────────────────────────────────────────────

function toNumber(v: unknown): number {
    return typeof v === 'number' ? v : Number(v ?? 0);
}
