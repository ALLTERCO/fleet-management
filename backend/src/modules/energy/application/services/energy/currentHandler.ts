/** Live power from in-memory status (no DB); lookup injected so tests skip DeviceCollector */

import {
    ENERGY_CURRENT_PARAMS_SCHEMA,
    type EnergyCurrentDevice,
    type EnergyCurrentParams,
    type EnergyCurrentResponse
} from '@contracts/energy';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    loadVirtualRoleSources,
    type VirtualRoleSource
} from '../../../../virtual-devices/application/services/virtualDevice/energySources';
import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {
    devicePowerChannels,
    type PowerChannel,
    sumChannels
} from '../../utils/energy/livePowerChannels.utils';
import {
    assertOneSelector,
    deviceRow
} from '../../utils/energyCurrentHandler.util';
import {meterCurrent} from '../../utils/energyCurrentHandlerEnergy.util';
import {resolveScope} from './queryHandler';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {
    ListMeters,
    LiveDeviceLookup
} from '../../types/energyCurrentHandler.types';

type LoadVirtualPowerSources = typeof loadVirtualRoleSources;

export async function handleEnergyCurrent(
    params: unknown,
    sender: SenderCapabilities,
    repo: EnergyRepository,
    lookup: LiveDeviceLookup,
    listMeters?: ListMeters,
    loadVirtualSources: LoadVirtualPowerSources = loadVirtualRoleSources
): Promise<EnergyCurrentResponse> {
    const validated = validateOrThrow<EnergyCurrentParams>(
        params,
        ENERGY_CURRENT_PARAMS_SCHEMA
    );
    assertOneSelector(validated);
    const detail = validated.detail ?? 'total';

    if (validated.meterIds !== undefined) {
        return meterCurrent({
            validated,
            sender,
            repo,
            lookup,
            listMeters,
            detail
        });
    }
    if (detail === 'meter') {
        throw DomainError.invalidParams('detail=meter requires meterIds');
    }

    const componentFilter = validated.components
        ? new Set(validated.components)
        : null;

    const {idMap, internalIds} = await resolveScope(sender, validated, repo);
    const organizationId = sender.getOrganizationId();
    const virtualIds = internalIds.filter((id) =>
        idMap[id]?.startsWith('vdev_')
    );
    const virtualRoles =
        organizationId && virtualIds.length > 0
            ? await loadVirtualSources(organizationId, virtualIds)
            : new Map<number, VirtualRoleSource[]>();
    const selectedIds = new Set(internalIds);
    const aliasedComponents = new Set<string>();
    for (const roles of virtualRoles.values()) {
        for (const role of roles) {
            if (
                role.series === 'energy' &&
                role.field === 'power' &&
                selectedIds.has(role.sourceDeviceListId)
            ) {
                aliasedComponents.add(
                    `${role.sourceDeviceListId}|${role.sourceComponentKey}`
                );
            }
        }
    }

    let total = 0;
    let onlineDevices = 0;
    const devices: EnergyCurrentDevice[] = [];

    for (const [rawId, shellyID] of Object.entries(idMap)) {
        const internalId = Number(rawId);
        if (virtualRoles.has(internalId)) continue;
        const dev = lookup(shellyID);
        const online = dev?.online ?? false;
        let channels = dev ? devicePowerChannels(dev) : [];
        channels = channels.filter(
            (c) => !aliasedComponents.has(`${internalId}|${c.componentKey}`)
        );
        if (componentFilter) {
            channels = channels.filter((c) =>
                componentFilter.has(c.componentKey)
            );
        }
        const watts = sumChannels(channels);
        total += watts;
        if (online) onlineDevices++;

        if (detail !== 'total') {
            devices.push(
                deviceRow({shellyID, online, watts, channels, detail})
            );
        }
    }

    for (const [virtualId, roles] of virtualRoles) {
        const shellyID = idMap[virtualId];
        const channels: PowerChannel[] = [];
        let online = false;
        const seen = new Set<string>();
        for (const role of roles) {
            if (role.series !== 'energy' || role.field !== 'power') continue;
            if (
                componentFilter &&
                !componentFilter.has(role.roleKey) &&
                !componentFilter.has(role.sourceComponentKey)
            ) {
                continue;
            }
            const dev = lookup(role.sourceExternalId);
            online ||= dev?.online ?? false;
            for (const channel of dev ? devicePowerChannels(dev) : []) {
                if (channel.componentKey !== role.sourceComponentKey) continue;
                const lineage = `${role.sourceDeviceListId}|${channel.componentKey}|${channel.phase}`;
                if (seen.has(lineage)) continue;
                seen.add(lineage);
                channels.push({...channel, componentKey: role.roleKey});
            }
        }
        const watts = sumChannels(channels);
        total += watts;
        if (online) onlineDevices++;
        if (detail !== 'total') {
            devices.push(
                deviceRow({shellyID, online, watts, channels, detail})
            );
        }
    }

    const response: EnergyCurrentResponse = {
        watts: total,
        asOf: new Date(Date.now()).toISOString(),
        onlineDevices
    };
    if (detail !== 'total') response.devices = devices;
    return response;
}
