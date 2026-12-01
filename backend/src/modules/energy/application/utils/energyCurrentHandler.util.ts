import {
    type EnergyCurrentDevice,
    type EnergyCurrentParams,
    type EnergyLogicalMeter
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import {type DeviceLive} from './energy/liveMeterPower.utils';
import {devicePowerChannels} from './energy/livePowerChannels.utils';

import type {
    DeviceRowParams,
    LiveDeviceLookup
} from '../types/energyCurrentHandler.types';

export function deviceRow({
    shellyID,
    online,
    watts,
    channels,
    detail
}: DeviceRowParams): EnergyCurrentDevice {
    const row: EnergyCurrentDevice = {shellyID, online, watts};
    if (detail === 'channel') {
        row.channels = channels.map((c) => ({
            componentKey: c.componentKey,
            phase: c.phase,
            watts: c.watts
        }));
    }
    return row;
}

// scope / devices / meterIds select the population three different ways; at most one may be set.
export function assertOneSelector(params: EnergyCurrentParams): void {
    const set = [params.scope, params.devices, params.meterIds].filter(
        (v) => v !== undefined
    );
    if (set.length > 1) {
        throw DomainError.invalidParams(
            'scope, devices and meterIds are mutually exclusive'
        );
    }
}

// meterIds mode: non-empty selector, no components, only total/meter detail
export function assertMeterMode(validated: EnergyCurrentParams): void {
    if (!validated.meterIds || validated.meterIds.length === 0) {
        throw DomainError.invalidParams('meterIds must not be empty');
    }
    if (validated.components !== undefined) {
        throw DomainError.invalidParams(
            'components is not supported with meterIds'
        );
    }
    const detail = validated.detail ?? 'total';
    if (detail !== 'total' && detail !== 'meter') {
        throw DomainError.invalidParams(
            'detail must be total or meter when meterIds is set'
        );
    }
}

// A formula meter has no live channels; reject rather than report 0, use Energy.Query
export function assertNoFormula(meters: readonly EnergyLogicalMeter[]): void {
    const formula = meters.filter((m) => m.aggregationMode === 'formula');
    if (formula.length > 0) {
        throw DomainError.invalidParams(
            `formula meters have no live power: ${formula
                .map((m) => m.id)
                .join(', ')} — use Energy.Query for their energy`
        );
    }
}

// Absent from the snapshot means no live power (0), distinct from inaccessible
export function buildDeviceLive(
    deviceIds: ReadonlySet<number>,
    idMap: Readonly<Record<number, string>>,
    lookup: LiveDeviceLookup
): Map<number, DeviceLive> {
    const out = new Map<number, DeviceLive>();
    for (const deviceId of deviceIds) {
        const shellyID = idMap[deviceId];
        if (!shellyID) continue;
        const dev = lookup(shellyID);
        out.set(deviceId, {
            online: dev?.online ?? false,
            channels: dev ? devicePowerChannels(dev) : []
        });
    }
    return out;
}
