// Health hooks: business modules register what full health reads, at app start.
const degradedChecks: Record<string, () => boolean> = {};
const runtimeStatusSources: Record<string, () => unknown> = {};

interface OverflowStreamReader {
    length(): Promise<number>;
    oldestAgeMs(): Promise<number | null>;
}
const overflowStreamSources: Record<string, () => OverflowStreamReader> = {};

export function registerOverflowStreamSource(
    name: string,
    get: () => OverflowStreamReader
): void {
    overflowStreamSources[name] = get;
}

/** The registered overflow stream; throws before one is registered. */
export function getOverflowStreamSource(name: string): OverflowStreamReader {
    const get = overflowStreamSources[name];
    if (!get) throw new Error(`no overflow stream source: ${name}`);
    return get();
}

export function registerDegradedCheck(
    name: string,
    check: () => boolean
): void {
    degradedChecks[name] = check;
}

export function registerRuntimeStatusSource(
    name: string,
    read: () => unknown
): void {
    runtimeStatusSources[name] = read;
}

/** True if any registered check reports degraded. */
export function isDegraded(): boolean {
    return Object.values(degradedChecks).some((check) => check());
}

/** The registered source's status, or the fallback before one is registered. */
export async function readRuntimeStatus(
    name: string,
    fallback: unknown
): Promise<unknown> {
    const read = runtimeStatusSources[name];
    return read ? await read() : fallback;
}
