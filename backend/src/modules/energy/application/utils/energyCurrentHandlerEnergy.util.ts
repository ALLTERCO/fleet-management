import {type EnergyCurrentResponse} from '@contracts/energy';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {type SenderCapabilities} from '../../public/types/energy.query.types';
import {
    type MeterDeviceChannels,
    meterLiveWatts
} from './energy/liveMeterPower.utils';
import {
    assertMeterMode,
    assertNoFormula,
    buildDeviceLive
} from './energyCurrentHandler.util';
import {accessibleShellyIds} from './energyDeviceAccessFilter.util';

import type {MeterCurrentParams} from '../types/energyCurrentHandler.types';

// Sums each meter's devices' channel power from the in-memory snapshot
export async function meterCurrent({
    validated,
    sender,
    repo,
    lookup,
    listMeters,
    detail
}: MeterCurrentParams): Promise<EnergyCurrentResponse> {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    if (!listMeters)
        throw DomainError.invalidParams('meter lookup unavailable');
    assertMeterMode(validated);

    const wanted = new Set(validated.meterIds);
    const selected = (await listMeters(org)).filter((m) => wanted.has(m.id));
    assertNoFormula(selected);

    const deviceIds = new Set<number>();
    for (const m of selected) {
        for (const p of m.points) deviceIds.add(p.deviceId);
    }
    // One fleet idMap for access and read, or an accessible offline device could be denied
    const {idMap} = repo.resolveFleetDevices();
    // Fail loud if any device is unreadable, never a partial sum understating the meter
    await assertDevicesAccessible(deviceIds, idMap, sender);

    const deviceLive = buildDeviceLive(deviceIds, idMap, lookup);
    const meterChannels: MeterDeviceChannels[] = selected.map((m) => ({
        id: m.id,
        points: m.points.map((p) => ({
            deviceId: p.deviceId,
            channel: p.channel
        }))
    }));
    const result = meterLiveWatts(meterChannels, deviceLive);

    const response: EnergyCurrentResponse = {
        watts: result.total,
        asOf: new Date(Date.now()).toISOString(),
        onlineDevices: result.onlineDevices
    };
    if (detail === 'meter') response.meters = result.perMeter;
    return response;
}

// An inaccessible device fails the read (Unauthorized); offline-but-accessible ones add 0
async function assertDevicesAccessible(
    deviceIds: ReadonlySet<number>,
    idMap: Readonly<Record<number, string>>,
    sender: SenderCapabilities
): Promise<void> {
    const shellyIDs: string[] = [];
    for (const id of deviceIds) {
        const shellyID = idMap[id];
        if (shellyID) shellyIDs.push(shellyID);
    }
    const allowed = await accessibleShellyIds(shellyIDs, sender);
    for (const id of deviceIds) {
        const shellyID = idMap[id];
        if (shellyID && !allowed.has(shellyID))
            throw new DomainError('PermissionDenied');
    }
}
