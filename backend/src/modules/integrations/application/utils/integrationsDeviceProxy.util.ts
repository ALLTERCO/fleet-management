import {deviceErrorToWireString} from '@platform/web/utils/webClassifyDeviceError.util';

import type {RegistryDevice} from '../types/integrationsDeviceProxy.types';

// One still frame; a device streaming more is cut off.
export const SNAPSHOT_MAX_BYTES = 8 * 2 ** 20;

/** Returns {id, tC} for each temperature sensor in the device status components. */
function collectTemperatures(
    status: Record<string, unknown> | undefined
): Array<{id: string; tC: number}> {
    if (!status) return [];
    const temps: Array<{id: string; tC: number}> = [];
    for (const key of Object.keys(status)) {
        const tC = (status[key] as {tC?: number} | null | undefined)?.tC;
        if (key.startsWith('temperature:') && tC != null) {
            temps.push({id: key, tC});
        }
    }
    return temps;
}

export function buildDeviceHealth(device: RegistryDevice) {
    return {
        model: device.info?.model || null,
        app: device.info?.app || null,
        gen: device.info?.gen || null,
        fw: device.info?.ver || null,
        mac: device.info?.mac || null,
        uptime: device.status?.sys?.uptime ?? null,
        ramFree: device.status?.sys?.ram_free ?? null,
        ramSize: device.status?.sys?.ram_size ?? null,
        fsFree: device.status?.sys?.fs_free ?? null,
        fsSize: device.status?.sys?.fs_size ?? null,
        temperatures: collectTemperatures(device.status)
    };
}

export function buildTransportHealth(
    device: RegistryDevice,
    lastReportTs: number | null
) {
    return {
        online: device.online,
        presence: device.presence || null,
        transport: device.transport?.name || null,
        pendingRpcs: device.transport?.pendingRpcCount ?? 0,
        lastReportTs,
        lastReportAge: lastReportTs
            ? Math.round((Date.now() - lastReportTs) / 1000)
            : null,
        rpcCheck: null as Record<string, unknown> | null
    };
}

export function buildNetworkQuality(device: RegistryDevice) {
    return {
        wifi: device.status?.wifi
            ? {
                  connected: device.status.wifi.status === 'got ip',
                  ssid: device.status.wifi.ssid || null,
                  rssi: device.status.wifi.rssi ?? null,
                  ip: device.status.wifi.sta_ip || null
              }
            : null,
        eth: device.status?.eth ? {ip: device.status.eth.ip || null} : null,
        cloud: device.status?.cloud?.connected ?? null
    };
}

export async function probeRpcSanity(
    device: RegistryDevice
): Promise<Record<string, unknown>> {
    const rpcStart = Date.now();
    try {
        const info = await device.sendRPC('Shelly.GetDeviceInfo', {});
        return {ok: true, elapsed: Date.now() - rpcStart, id: info?.id};
    } catch (e) {
        return {
            ok: false,
            elapsed: Date.now() - rpcStart,
            error: deviceErrorToWireString(e)
        };
    }
}

export async function probeAdvanced(
    device: RegistryDevice
): Promise<Record<string, unknown>> {
    const advStart = Date.now();
    try {
        const methods = await device.sendRPC('Shelly.ListMethods', {});
        return {
            listMethods: {
                ok: true,
                elapsed: Date.now() - advStart,
                count: methods?.methods?.length || 0,
                methods: methods?.methods || []
            }
        };
    } catch (e) {
        return {
            listMethods: {
                ok: false,
                elapsed: Date.now() - advStart,
                error: deviceErrorToWireString(e)
            }
        };
    }
}
