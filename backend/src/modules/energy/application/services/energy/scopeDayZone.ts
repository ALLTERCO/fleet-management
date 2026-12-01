import {costDayZone} from '../../utils/energyCostDay.util';

import type {TariffSpec} from '@contracts/tariff';
import type {ScopeDayZoneTariffs} from '../../types/energyScopeDayZone.types';

/** Shared billing-day zone of the scope's channels, else the org's; a device tariff counts for all its channels (shortcut) */
export async function scopeDayZone(
    org: string,
    devices: readonly string[],
    tariffs: ScopeDayZoneTariffs,
    organizationZone: string
): Promise<string> {
    if (devices.length === 0) return organizationZone;
    const inScope = new Set(devices);
    const channels = (await tariffs.listAssignments(org)).filter(
        (row) =>
            row.scope_level === 'channel' &&
            row.commodity === 'electricity' &&
            row.device_external_id !== null &&
            inScope.has(row.device_external_id)
    );
    const keys = new Map<string, {device: string; channel: number | null}>();
    for (const device of devices) {
        keys.set(`${device}|`, {device, channel: null});
    }
    for (const row of channels) {
        const device = row.device_external_id ?? '';
        keys.set(`${device}|${row.channel}`, {device, channel: row.channel});
    }
    const points = [...keys.values()].flatMap(({device, channel}) =>
        (['import', 'export'] as const).map((direction) => ({
            deviceExternalId: device,
            channel,
            commodity: 'electricity' as const,
            direction
        }))
    );
    const resolved = await tariffs.resolveAssignments(org, points);
    const ids = [
        ...new Set(
            resolved.flatMap((r) => (r.tariffId === null ? [] : [r.tariffId]))
        )
    ];
    const specs = new Map(
        await Promise.all(
            ids.map(async (id) => [id, await tariffs.get(org, id)] as const)
        )
    );
    const byPoint = new Map<
        string,
        {import: TariffSpec | null; export: TariffSpec | null}
    >();
    for (const r of resolved) {
        const key = `${r.deviceExternalId}|${r.channel ?? ''}`;
        const entry = byPoint.get(key) ?? {import: null, export: null};
        entry[r.direction] =
            r.tariffId === null ? null : (specs.get(r.tariffId) ?? null);
        byPoint.set(key, entry);
    }
    const zones = new Set<string>();
    for (const entry of byPoint.values()) {
        if (!entry.import && !entry.export) continue;
        zones.add(costDayZone(entry.import, entry.export, organizationZone));
    }
    return zones.size === 1 ? [...zones][0] : organizationZone;
}
