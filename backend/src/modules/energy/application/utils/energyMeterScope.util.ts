// A logical meter as bill scope: its whole connection (every device and owned channel)
import {utilityTypeForCommodity} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import type {EnergyCommodity, EnergyLogicalMeter} from '@contracts/energy';
import type {MeterBillingScope} from '../types/energyMeterScope.types';
import type {
    DeviceAccessFilter,
    ExternalIdReader
} from '../types/energyMeterScopeBilling.types';

export async function resolveMeterBillingScope(input: {
    meterIds: readonly number[];
    meters: readonly EnergyLogicalMeter[];
    commodity: EnergyCommodity;
    repo: ExternalIdReader;
    sender: DeviceAccessFilter;
}): Promise<MeterBillingScope> {
    const selected = selectMeters(input.meterIds, input.meters);
    for (const meter of selected) assertMeterIsBillable(meter, input.commodity);
    const internalIds = meteredDeviceIds(selected);
    const idMap = await input.repo.resolveExternalIds(internalIds);
    assertEveryDeviceResolved(internalIds, idMap);
    await assertCallerReadsWholeConnection(idMap, input.sender);
    return {
        internalIds,
        idMap,
        channelKeys: pointKeys(selected, idMap)
    };
}

function selectMeters(
    meterIds: readonly number[],
    meters: readonly EnergyLogicalMeter[]
): EnergyLogicalMeter[] {
    const byId = new Map(meters.map((meter) => [meter.id, meter]));
    return meterIds.map((id) => {
        const meter = byId.get(id);
        if (!meter) throw DomainError.notFound('meter', String(id));
        return meter;
    });
}

function assertMeterIsBillable(
    meter: EnergyLogicalMeter,
    commodity: EnergyCommodity
): void {
    if (meter.aggregationMode === 'formula') {
        throw meterRefusal(
            `Meter ${meter.id} is a calculated meter. It combines other meters rather than measuring a connection, so it cannot be billed.`
        );
    }
    const expected = utilityTypeForCommodity(commodity);
    if (meter.utilityType !== expected) {
        throw meterRefusal(
            `Meter ${meter.id} meters ${meter.utilityType}, not the ${commodity} connection being billed.`
        );
    }
    if (meter.points.length === 0) {
        throw meterRefusal(`Meter ${meter.id} has no metering points.`);
    }
}

function meteredDeviceIds(meters: readonly EnergyLogicalMeter[]): number[] {
    const ids = new Set<number>();
    for (const meter of meters) {
        for (const point of meter.points) ids.add(point.deviceId);
    }
    return [...ids].sort((left, right) => left - right);
}

/** A device the meter names but Fleet lacks would shrink the connection: error, not a smaller bill */
function assertEveryDeviceResolved(
    internalIds: readonly number[],
    idMap: Readonly<Record<number, string>>
): void {
    const missing = internalIds.filter((id) => idMap[id] === undefined);
    if (missing.length > 0) {
        throw meterRefusal(
            `The connection names devices Fleet no longer holds: ${missing.join(', ')}.`
        );
    }
}

/** Partial read access would understate usage and peak, so refuse instead of a smaller bill */
async function assertCallerReadsWholeConnection(
    idMap: Readonly<Record<number, string>>,
    sender: DeviceAccessFilter
): Promise<void> {
    const externalIds = Object.values(idMap);
    const accessible = await sender.filterAccessibleDevices(externalIds);
    const hidden = externalIds.filter((id) => !accessible.has(id));
    if (hidden.length > 0) {
        throw new DomainError('PermissionDenied', {
            message: `The connection includes devices you cannot read: ${hidden.join(', ')}.`
        });
    }
}

function pointKeys(
    meters: readonly EnergyLogicalMeter[],
    idMap: Readonly<Record<number, string>>
): Set<string> {
    const keys = new Set<string>();
    for (const meter of meters) {
        for (const point of meter.points) {
            keys.add(`${idMap[point.deviceId]}|${point.channel}`);
        }
    }
    return keys;
}

function meterRefusal(message: string): DomainError {
    return new DomainError('ValidationFailed', {message, field: 'meterIds'});
}

/** True when meters own every recorded channel; demand is per device; unattributable rows are not owned */
export function meterOwnsEveryMeasuredChannel(input: {
    channelKeys: ReadonlySet<string>;
    idMap: Readonly<Record<number, string>>;
    measured: ReadonlyArray<{device: number; channel: number | null}>;
}): boolean {
    return input.measured.every(
        (row) =>
            row.channel !== null &&
            input.channelKeys.has(`${input.idMap[row.device]}|${row.channel}`)
    );
}
