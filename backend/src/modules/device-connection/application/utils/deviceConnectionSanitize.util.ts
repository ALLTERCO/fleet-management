import type {
    DeviceInfoEnrichment,
    SanitizedStatusShape
} from '../types/WaitingRoom/types';

export const COMPONENT_KEY_RE = /^[a-z_]+:\d+$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object';
}

export function getRecord(
    source: Record<string, unknown> | undefined,
    key: string
): Record<string, unknown> | undefined {
    if (!source) return undefined;
    try {
        const value = source[key];
        return isRecord(value) ? value : undefined;
    } catch {
        return undefined;
    }
}

export function getNumber(
    source: Record<string, unknown> | undefined,
    key: string
): number | undefined {
    if (!source) return undefined;
    try {
        const value = source[key];
        return typeof value === 'number' && Number.isFinite(value)
            ? value
            : undefined;
    } catch {
        return undefined;
    }
}

export function getBoolean(
    source: Record<string, unknown> | undefined,
    key: string
): boolean | undefined {
    if (!source) return undefined;
    try {
        const value = source[key];
        return typeof value === 'boolean' ? value : undefined;
    } catch {
        return undefined;
    }
}

export function assignIfDefined<T extends object, K extends keyof T>(
    target: T,
    key: K,
    value: T[K] | undefined
) {
    if (value !== undefined) target[key] = value;
}

export function mergeDeviceInfo(
    status: SanitizedStatusShape,
    info: DeviceInfoEnrichment
): SanitizedStatusShape {
    if (Object.keys(info).length === 0) return status;

    const merged: SanitizedStatusShape = {...status};
    const sys: NonNullable<SanitizedStatusShape['sys']> = {
        ...(merged.sys ?? {})
    };

    if (info.fw_id !== undefined) sys.fw_id = info.fw_id;
    if (info.ver !== undefined) sys.ver = info.ver;
    if (info.gen !== undefined) sys.gen = info.gen;
    if (info.app !== undefined) sys.app = info.app;

    if (
        info.name !== undefined ||
        info.profile !== undefined ||
        info.model !== undefined ||
        info.productName !== undefined ||
        info.xt1Services !== undefined ||
        info.xt1SvcType !== undefined
    ) {
        const device = {...(sys.device ?? {})};
        if (info.name !== undefined) device.name = info.name;
        if (info.profile !== undefined) device.profile = info.profile;
        if (info.model !== undefined) device.model = info.model;
        if (info.productName !== undefined)
            device.productName = info.productName;
        if (info.xt1Services !== undefined)
            device.xt1Services = info.xt1Services;
        if (info.xt1SvcType !== undefined) device.xt1SvcType = info.xt1SvcType;
        sys.device = device;
    }

    merged.sys = sys;
    return merged;
}
