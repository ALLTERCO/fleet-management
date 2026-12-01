import {tuning} from '@platform/config/tuning';

import {modelFromShellyIdPrefix} from '../../../../devices/application/utils/shellyIdPrefixModels';
import {
    assignIfDefined,
    COMPONENT_KEY_RE,
    getBoolean,
    getNumber,
    getRecord,
    isRecord
} from '../../utils/deviceConnectionSanitize.util';

import type {
    DeviceInfoEnrichment,
    SanitizedStatusShape
} from '../../types/WaitingRoom/types';

function getString(
    source: Record<string, unknown> | undefined,
    key: string
): string | undefined {
    if (!source) return undefined;
    try {
        const value = source[key];
        if (typeof value !== 'string') return undefined;
        return value.slice(0, tuning.waitingRoom.sanitizeMaxStringLen);
    } catch {
        return undefined;
    }
}

function sanitizeComponents(
    raw: Record<string, unknown>,
    target: SanitizedStatusShape
) {
    let kept = 0;
    for (const key of Object.keys(raw)) {
        if (!COMPONENT_KEY_RE.test(key)) continue;
        target[key] = {};
        kept++;
        if (kept >= tuning.waitingRoom.sanitizeMaxComponentKeys) break;
    }
}

export function sanitizeStatus(raw: unknown): SanitizedStatusShape {
    if (!isRecord(raw)) return {};

    const status: SanitizedStatusShape = {};

    const wifi = getRecord(raw, 'wifi');
    if (wifi) {
        const sanitizedWifi: NonNullable<SanitizedStatusShape['wifi']> = {};
        assignIfDefined(sanitizedWifi, 'sta_ip', getString(wifi, 'sta_ip'));
        assignIfDefined(sanitizedWifi, 'ssid', getString(wifi, 'ssid'));
        assignIfDefined(sanitizedWifi, 'rssi', getNumber(wifi, 'rssi'));
        if (Object.keys(sanitizedWifi).length > 0) status.wifi = sanitizedWifi;
    }

    const eth = getRecord(raw, 'eth');
    if (eth) {
        const sanitizedEth: NonNullable<SanitizedStatusShape['eth']> = {};
        assignIfDefined(sanitizedEth, 'ip', getString(eth, 'ip'));
        if (Object.keys(sanitizedEth).length > 0) status.eth = sanitizedEth;
    }

    const sys = getRecord(raw, 'sys');
    if (sys) {
        const sanitizedSys: NonNullable<SanitizedStatusShape['sys']> = {};
        assignIfDefined(sanitizedSys, 'mac', getString(sys, 'mac'));
        assignIfDefined(sanitizedSys, 'fw_id', getString(sys, 'fw_id'));
        assignIfDefined(sanitizedSys, 'ver', getString(sys, 'ver'));
        assignIfDefined(sanitizedSys, 'gen', getNumber(sys, 'gen'));
        assignIfDefined(sanitizedSys, 'app', getString(sys, 'app'));
        assignIfDefined(sanitizedSys, 'uptime', getNumber(sys, 'uptime'));
        assignIfDefined(sanitizedSys, 'unixtime', getNumber(sys, 'unixtime'));
        // Lets the card flag a sleeper and the entry TTL outlive the sleep cycle
        assignIfDefined(
            sanitizedSys,
            'wakeup_period',
            getNumber(sys, 'wakeup_period')
        );

        const sysDevice = getRecord(sys, 'device');
        if (sysDevice) {
            const device: NonNullable<
                NonNullable<SanitizedStatusShape['sys']>['device']
            > = {};
            assignIfDefined(device, 'name', getString(sysDevice, 'name'));
            assignIfDefined(device, 'profile', getString(sysDevice, 'profile'));
            assignIfDefined(device, 'model', getString(sysDevice, 'model'));
            if (Object.keys(device).length > 0) sanitizedSys.device = device;
        }

        const stable = getRecord(getRecord(sys, 'available_updates'), 'stable');
        const stableVersion = getString(stable, 'version');
        if (stableVersion !== undefined) {
            sanitizedSys.available_updates = {
                stable: {version: stableVersion}
            };
        }

        if (Object.keys(sanitizedSys).length > 0) status.sys = sanitizedSys;
    }

    const cloudConnected = getBoolean(getRecord(raw, 'cloud'), 'connected');
    if (cloudConnected !== undefined) {
        status.cloud = {connected: cloudConnected};
    }

    const mqttConnected = getBoolean(getRecord(raw, 'mqtt'), 'connected');
    if (mqttConnected !== undefined) {
        status.mqtt = {connected: mqttConnected};
    }

    const bleEnabled = getBoolean(getRecord(raw, 'ble'), 'enabled');
    if (bleEnabled !== undefined) {
        status.ble = {enabled: bleEnabled};
    }

    assignIfDefined(status, 'auth_en', getBoolean(raw, 'auth_en'));
    sanitizeComponents(raw, status);

    return status;
}

export function sanitizePendingPayload(jdoc: unknown): {
    shellyID?: string;
    status: SanitizedStatusShape;
} {
    if (!isRecord(jdoc)) return {status: {}};

    const pending: {shellyID?: string; status: SanitizedStatusShape} = {
        status: sanitizeStatus(getRecord(jdoc, 'status') ?? {})
    };
    const shellyID = getString(jdoc, 'shellyID');
    if (shellyID !== undefined) pending.shellyID = shellyID;
    return pending;
}

// Walk all svc* keys, not just svc0, to be ready for multi-service XT1
function extractXt1Services(
    jwt: Record<string, unknown> | undefined
): Record<string, string> | undefined {
    const xt1 = getRecord(jwt, 'xt1');
    if (!xt1) return undefined;
    const services: Record<string, string> = {};
    for (const key of Object.keys(xt1)) {
        const match = /^svc(\d+)$/.exec(key);
        if (!match) continue;
        const type = getString(getRecord(xt1, key), 'type');
        if (type !== undefined) services[match[1]] = type;
    }
    return Object.keys(services).length > 0 ? services : undefined;
}

export function sanitizeDeviceInfo(raw: unknown): DeviceInfoEnrichment {
    if (!isRecord(raw)) return {};
    const result: DeviceInfoEnrichment = {};
    assignIfDefined(result, 'fw_id', getString(raw, 'fw_id'));
    assignIfDefined(result, 'ver', getString(raw, 'ver'));
    assignIfDefined(result, 'gen', getNumber(raw, 'gen'));
    assignIfDefined(result, 'app', getString(raw, 'app'));
    assignIfDefined(result, 'name', getString(raw, 'name'));
    assignIfDefined(result, 'profile', getString(raw, 'profile'));
    assignIfDefined(result, 'model', getString(raw, 'model'));

    const jwt = getRecord(raw, 'jwt');
    assignIfDefined(result, 'productName', getString(jwt, 'n'));

    const xt1Services = extractXt1Services(jwt);
    if (xt1Services !== undefined) {
        result.xt1Services = xt1Services;
        // Lowest-index service shortcut so single-service readers needn't walk the map
        const lowestKey = Object.keys(xt1Services).sort(
            (a, b) => Number(a) - Number(b)
        )[0];
        result.xt1SvcType = xt1Services[lowestKey];
    }
    return result;
}

// Record may predate GetDeviceInfo and lack sys.device.model; shellyID prefix hints one
export function withResolvedDeviceModel(
    shellyID: string,
    status: unknown
): unknown {
    if (!isRecord(status)) return status;
    const sys = getRecord(status, 'sys');
    const device = getRecord(sys, 'device');
    const reported = getString(device, 'model');
    if (reported !== undefined && reported.length > 0) return status;
    const resolved = modelFromShellyIdPrefix(shellyID);
    if (resolved === undefined) return status;
    return {
        ...status,
        sys: {...(sys ?? {}), device: {...(device ?? {}), model: resolved}}
    };
}
