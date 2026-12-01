const PAGE_GROUPS = new Set([
    'overview',
    'devices',
    'organize',
    'dash',
    'settings',
    'alerts',
    'energy',
    'reports',
    'operations',
    'map',
    'billing',
    'parking',
    'bookings',
    'login'
]);
const ENTRY_TYPES = ['resource', 'longtask', 'event'] as const;
type EntryType = (typeof ENTRY_TYPES)[number];
type Availability = 'off' | 'active' | 'unsupported' | 'failed';

export interface BrowserResourcePage {
    page: string;
    visibility: 'visible' | 'hidden';
    observedMs: number;
    resources: number;
    transferBytes: number;
    zeroTransferResources: number;
    longTasks: number;
    longTaskMs: number;
    slowEvents: number;
    slowEventMaxMs: number;
    navigations: number;
    navigationMaxMs: number;
    // 75th percentile of the last NAVIGATION_SAMPLES loads: the typical slow one.
    navigationP75Ms: number;
}

const NAVIGATION_SAMPLES = 100;

// Nearest-rank 75th percentile.
function p75(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.75) - 1] ?? 0;
}

interface MemorySample {
    status: 'unsupported' | 'idle' | 'pending' | 'measured' | 'failed';
    bytes?: number;
    measuredAt?: number;
}

type MemoryPerformance = Performance & {
    measureUserAgentSpecificMemory?: () => Promise<{bytes: number}>;
};

function memoryAvailable(): boolean {
    return (
        globalThis.isSecureContext === true &&
        globalThis.crossOriginIsolated === true &&
        typeof (performance as MemoryPerformance)
            .measureUserAgentSpecificMemory === 'function'
    );
}

function pageGroup(route: string): string {
    const section = route.split(/[?#]/, 1)[0].split('/')[1];
    return PAGE_GROUPS.has(section) ? section : 'other';
}

export function createBrowserResourceCollector() {
    let enabled = false;
    let generation = 0;
    let page = 'other';
    let visibility: 'visible' | 'hidden' = 'visible';
    let windowStarted = 0;
    let startedAt: number | null = null;
    let memory: MemorySample = {status: 'unsupported'};
    let memoryPending = false;
    // The first navigation is timed from the tab opening (time origin 0).
    let navigationStart = 0;
    let firstNavigation = true;
    let hiddenAt = -1;
    const pages = new Map<string, BrowserResourcePage>();
    const navigationSamples = new Map<BrowserResourcePage, number[]>();
    const observers: PerformanceObserver[] = [];
    const availability: Record<EntryType, Availability> = {
        resource: 'off',
        longtask: 'off',
        event: 'off'
    };

    function currentPage(): BrowserResourcePage {
        const key = `${page}:${visibility}`;
        let row = pages.get(key);
        if (!row) {
            row = {
                page,
                visibility,
                observedMs: 0,
                resources: 0,
                transferBytes: 0,
                zeroTransferResources: 0,
                longTasks: 0,
                longTaskMs: 0,
                slowEvents: 0,
                slowEventMaxMs: 0,
                navigations: 0,
                navigationMaxMs: 0,
                navigationP75Ms: 0
            };
            pages.set(key, row);
        }
        return row;
    }

    function record(entries: PerformanceEntry[]): void {
        if (!enabled) return;
        for (const entry of entries) {
            if (
                !Number.isFinite(entry.startTime) ||
                entry.startTime < windowStarted ||
                !Number.isFinite(entry.duration) ||
                entry.duration < 0
            )
                continue;
            const row = currentPage();
            if (entry.entryType === 'longtask') {
                row.longTasks++;
                row.longTaskMs += entry.duration;
            } else if (entry.entryType === 'event') {
                row.slowEvents++;
                row.slowEventMaxMs = Math.max(
                    row.slowEventMaxMs,
                    entry.duration
                );
            } else if (entry.entryType === 'resource') {
                if (
                    entry.name
                        ?.split(/[?#]/, 1)[0]
                        .endsWith('/ui-identity.json')
                )
                    continue;
                const bytes = (entry as PerformanceResourceTiming).transferSize;
                if (!Number.isFinite(bytes) || bytes < 0) continue;
                row.resources++;
                row.transferBytes += bytes;
                if (bytes === 0) row.zeroTransferResources++;
            }
        }
    }

    function drain(): void {
        for (const observer of observers) record(observer.takeRecords());
    }

    function closeWindow(): void {
        drain();
        const now = performance.now();
        currentPage().observedMs += Math.max(0, now - windowStarted);
        windowStarted = now;
    }

    function visibilityChanged(): void {
        closeWindow();
        visibility =
            document.visibilityState === 'hidden' ? 'hidden' : 'visible';
        if (visibility === 'hidden') hiddenAt = performance.now();
        currentPage();
    }

    function navigationStarted(): void {
        if (firstNavigation) firstNavigation = false;
        else navigationStart = performance.now();
    }

    // Counted after the next paint; a tab hidden meanwhile would inflate it.
    function navigationDone(): void {
        if (!enabled || typeof requestAnimationFrame !== 'function') return;
        const started = navigationStart;
        const token = generation;
        requestAnimationFrame(() =>
            setTimeout(() => {
                if (generation !== token || !enabled || hiddenAt >= started)
                    return;
                const row = currentPage();
                const ms = performance.now() - started;
                const samples = navigationSamples.get(row) ?? [];
                samples.push(ms);
                if (samples.length > NAVIGATION_SAMPLES) samples.shift();
                navigationSamples.set(row, samples);
                row.navigations++;
                row.navigationMaxMs = Math.max(row.navigationMaxMs, ms);
                row.navigationP75Ms = p75(samples);
            }, 0)
        );
    }

    function start(): void {
        if (enabled) return;
        enabled = true;
        const token = ++generation;
        startedAt = Date.now();
        windowStarted = performance.now();
        visibility =
            document.visibilityState === 'hidden' ? 'hidden' : 'visible';
        memory = {status: memoryAvailable() ? 'idle' : 'unsupported'};
        if (visibility === 'hidden') hiddenAt = windowStarted;
        currentPage();
        for (const type of ENTRY_TYPES) {
            if (
                typeof PerformanceObserver === 'undefined' ||
                !PerformanceObserver.supportedEntryTypes?.includes(type)
            ) {
                availability[type] = 'unsupported';
                continue;
            }
            let observer: PerformanceObserver | undefined;
            try {
                observer = new PerformanceObserver((list) => {
                    if (generation === token) record(list.getEntries());
                });
                const options: PerformanceObserverInit & {
                    durationThreshold?: number;
                } = {type};
                if (type === 'event') options.durationThreshold = 16;
                observer.observe(options);
                observers.push(observer);
                availability[type] = 'active';
            } catch {
                observer?.disconnect();
                availability[type] = 'failed';
            }
        }
        document.addEventListener('visibilitychange', visibilityChanged);
    }

    function stop(): void {
        enabled = false;
        generation++;
        for (const observer of observers) observer.disconnect();
        observers.length = 0;
        document.removeEventListener('visibilitychange', visibilityChanged);
        pages.clear();
        navigationSamples.clear();
        startedAt = null;
        memory = {status: memoryAvailable() ? 'idle' : 'unsupported'};
        for (const type of ENTRY_TYPES) availability[type] = 'off';
    }

    function setPage(route: string): void {
        const next = pageGroup(route);
        if (next === page) return;
        if (enabled) closeWindow();
        page = next;
        if (enabled) currentPage();
    }

    async function sampleMemory(): Promise<void> {
        if (
            !enabled ||
            visibility === 'hidden' ||
            memoryPending ||
            !memoryAvailable()
        )
            return;
        const token = generation;
        memoryPending = true;
        memory = {status: 'pending'};
        try {
            const result = await (
                performance as MemoryPerformance
            ).measureUserAgentSpecificMemory?.();
            if (generation !== token || !enabled) return;
            memory =
                result && Number.isFinite(result.bytes) && result.bytes >= 0
                    ? {
                          status: 'measured',
                          bytes: result.bytes,
                          measuredAt: Date.now()
                      }
                    : {status: 'failed'};
        } catch {
            if (generation === token && enabled) memory = {status: 'failed'};
        } finally {
            memoryPending = false;
        }
    }

    function snapshot() {
        if (enabled) drain();
        return {
            enabled,
            startedAt,
            sampledAt: Date.now(),
            availability: {...availability},
            memory: {...memory},
            pages: [...pages.values()].map((row) => ({
                ...row,
                observedMs:
                    row.observedMs +
                    (enabled &&
                    row.page === page &&
                    row.visibility === visibility
                        ? Math.max(0, performance.now() - windowStarted)
                        : 0)
            }))
        };
    }

    return {
        start,
        stop,
        setPage,
        navigationStarted,
        navigationDone,
        sampleMemory,
        snapshot
    };
}

export const browserResources = createBrowserResourceCollector();
export type BrowserResourceSnapshot = ReturnType<
    typeof browserResources.snapshot
>;
