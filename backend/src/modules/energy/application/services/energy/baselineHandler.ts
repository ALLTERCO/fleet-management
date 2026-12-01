// Energy.Baseline turns the gated SQL rows into one dense local-week profile.

import {baselineScopeType} from '@contracts/_baselineTags';
import {rawCall} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    DEFAULT_MIN_WEEKS,
    decodeBaselineChangeRows,
    decodeBaselineRows,
    decodeBaselineTempRows,
    densify,
    summariseBands
} from '../../utils/energyBaselineHandler.util';
import {senderCanAccessDevice} from './deviceAccessFilter';

import type {
    EnergyBaselineParams,
    EnergyBaselineResponse
} from '@contracts/energy';
import type {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import type {
    BaselineChangeFetcher,
    BaselineDeps,
    BaselineFetcher,
    BaselineRow,
    BaselineTempFetcher
} from '../../types/energyBaselineHandler.types';
import type {BaselineSender} from '../../types/energyBaselineHandlerEnergy.types';

export const productionBaselineFetcher: BaselineFetcher = async (input) => {
    const result = await rawCall('fm.fn_hour_of_week_baseline', {
        p_organization_id: input.organizationId,
        p_device: input.deviceId,
        p_channel: input.channel,
        p_tag: input.tag,
        p_min_weeks: input.minWeeks
    });
    return decodeBaselineRows(result, 'fm.fn_hour_of_week_baseline');
};

export const productionBaselineTempFetcher: BaselineTempFetcher = async (
    input
) => {
    const result = await rawCall('fm.fn_baseline_temp_bands', {
        p_organization_id: input.organizationId,
        p_device: input.deviceId,
        p_channel: input.channel,
        p_tag: input.tag,
        p_band: null,
        p_min_weeks: input.minWeeks
    });
    return decodeBaselineTempRows(result, 'fm.fn_baseline_temp_bands');
};

export const productionBaselineChangeFetcher: BaselineChangeFetcher = async (
    input
) => {
    const result = await rawCall('fm.fn_baseline_change_state', {
        p_organization_id: input.organizationId,
        p_device: input.deviceId,
        p_channel: input.channel,
        p_tag: input.tag
    });
    const rows = decodeBaselineChangeRows(
        result,
        'fm.fn_baseline_change_state'
    );
    return rows[0] ?? null;
};

export const productionBaselineLookup = (
    shellyID: string,
    devicesRegistry: DevicesRegistryFacade
) => {
    const device = devicesRegistry.getDevice(shellyID);
    return device ? {id: device.id, shellyID: device.shellyID} : undefined;
};

export async function handleEnergyBaseline(
    params: EnergyBaselineParams,
    sender: BaselineSender,
    deps: BaselineDeps
): Promise<EnergyBaselineResponse> {
    const organizationId = requireOrganizationId(sender, params);

    const device = deps.lookup(params.shellyID);
    if (!device) throw DomainError.notFound('device', params.shellyID);

    if (!(await senderCanAccessDevice(device.id, sender))) {
        throw new DomainError('PermissionDenied');
    }

    const scopeType = baselineScopeType(params.tag);
    const channel = scopeType === 'device' ? 0 : (params.channel ?? 0);
    const query = {
        organizationId,
        deviceId: device.id,
        channel,
        tag: params.tag,
        minWeeks: params.minWeeks ?? DEFAULT_MIN_WEEKS
    };

    const [plainRows, tempRows, change] = await Promise.all([
        deps.fetch(query),
        deps.fetchTemp(query),
        deps.fetchChange({
            organizationId,
            deviceId: device.id,
            channel,
            tag: params.tag
        })
    ]);

    const bandRows = params.temperatureBand
        ? tempRows.filter((row) => row.temp_band === params.temperatureBand)
        : [];
    const temperatureAdjusted = bandRows.length > 0;
    const source: readonly BaselineRow[] = temperatureAdjusted
        ? bandRows
        : plainRows;
    const {cells, readyCells} = densify(source);
    const first = source[0];

    return {
        shellyID: device.shellyID,
        deviceId: device.id,
        scopeType,
        channel,
        tag: params.tag,
        binScheme: first?.bin_scheme ?? null,
        timezone: first?.timezone ?? null,
        firstSeenDay: first?.first_seen_day
            ? String(first.first_seen_day)
            : null,
        windowFromDay: first?.window_from_day
            ? String(first.window_from_day)
            : null,
        excludedDays: first ? Number(first.excluded_days) : 0,
        computedAt: first?.computed_at ? String(first.computed_at) : null,
        readyCells,
        cells,
        temperatureAdjusted,
        temperatureBands: summariseBands(tempRows),
        changeState: change?.state ?? 'ok',
        changeDetectedOn: change?.changed_on ? String(change.changed_on) : null,
        changeDirection: change?.direction ?? null
    };
}
