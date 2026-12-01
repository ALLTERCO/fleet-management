// Single helper for reading Vite env vars with safe fallback parsing.
// Keeps `import.meta.env.X` references out of business logic so tests can
// inject values and helpers stay framework-agnostic.

type EnvBag = Record<string, string | undefined>;

function envBag(): EnvBag {
    return (import.meta.env ?? {}) as unknown as EnvBag;
}

// Answer — env var as a number, falling back when missing/unparsable.
export function readEnvNumber(name: string, fallback: number): number {
    const raw = envBag()[name];
    if (raw == null || raw === '') return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
}
