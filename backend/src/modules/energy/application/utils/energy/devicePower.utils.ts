/** Device-total tags, not per-phase means: averaging power reads a third of a 3-phase load */

/** Per-phase tag -> the meter's own device total, the ladder's fallback. */
export const DEVICE_POWER_TAG_PAIRS: Readonly<Record<string, string>> =
    Object.freeze({
        power: 'total_power',
        apparent_power: 'total_apparent_power'
    });

/** The only domain the ladder reads; any other domain stays on the generic reader. */
export const DEVICE_POWER_DOMAIN = 'ac_mains';

interface DevicePowerRouting {
    readonly tags: readonly string[];
    /** Undefined means "every commodity", which still includes AC mains. */
    readonly commodity?: string;
    readonly electricalSource?: string;
    readonly bucket: string;
}

/** Requested tags the device-power ladder answers; empty means the generic reader */
export function devicePowerTags(request: DevicePowerRouting): string[] {
    // Raw or rollup implementation by bucket; both share the device-total rule and AC scope
    if (
        request.commodity !== undefined &&
        request.commodity !== 'electricity'
    ) {
        return [];
    }
    if (
        request.electricalSource !== undefined &&
        request.electricalSource !== DEVICE_POWER_DOMAIN
    ) {
        return [];
    }
    return request.tags.filter((tag) => tag in DEVICE_POWER_TAG_PAIRS);
}
