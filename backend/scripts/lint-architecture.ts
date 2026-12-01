// CI gate: architectural invariants enforced via grep. Each rule names
// a pattern, an allowlist of file paths that may legitimately match,
// and the reason it exists. Add new rules here as patterns stabilise.

import * as fs from 'node:fs';
import * as path from 'node:path';

import {type CleanFinding, checkCleanCode} from './lint-architecture/cleanCode';
import {CONVENTION_BASELINE} from './lint-architecture/conventionBaseline';
import {
    applyKnownFindings,
    type ConventionFinding,
    checkModule,
    checkModuleFiles,
    checkTree,
    deferredSizeReasons,
    enrolledModules,
    enrolledPlatformModules,
    staleSizeEntries
} from './lint-architecture/moduleConventions';

interface Rule {
    name: string;
    pattern: RegExp;
    allowlist: Set<string>;
    why: string;
    // Every allowlisted file must still match, so the list cannot go stale.
    shrinkOnly?: true;
}

interface StaleEntry {
    rule: string;
    file: string;
}

interface Violation {
    rule: string;
    file: string;
    line: number;
    text: string;
    why: string;
}

const ROOTS = ['src'];

export function conventionFindings(
    root: string,
    known: Readonly<Record<string, string>> = CONVENTION_BASELINE
): (ConventionFinding | CleanFinding)[] {
    // The clean code rules never read the baseline: every finding blocks (6.11 R9).
    return [...baselinedFindings(root, known), ...checkCleanCode(root)];
}

/** Findings of the rules that have a baseline; the baseline script records only these. */
export function baselinedFindings(
    root: string,
    known: Readonly<Record<string, string>> = CONVENTION_BASELINE
): ConventionFinding[] {
    const enrolled = enrolledModules(root);
    const platform = enrolledPlatformModules(root);
    return applyKnownFindings(
        [
            ...enrolled.flatMap((m) => checkModule(root, m)),
            // A platform module's old src/modules folder stays checked while files are still on their way.
            ...platform.flatMap((p) =>
                checkModule(root, p.name, {
                    dir: `src/platform/${p.area}`,
                    leftover: `src/modules/${p.name}`,
                    area: true
                })
            ),
            ...checkTree(root),
            ...checkModuleFiles(root, enrolled, platform),
            ...staleSizeEntries(root),
            ...deferredSizeReasons()
        ],
        known
    );
}

export const RULES: Rule[] = [
    {
        name: 'fm-redis-env-read',
        pattern: /process\.env\.FM_REDIS_(URL|DISABLED|KEY_PREFIX)/,
        allowlist: new Set(['src/platform/config/tuning.ts']),
        why: 'FM_REDIS_* env reads must go through tuning.ts. Consumers read tuning.redisUrl / tuning.redisDisabled / tuning.redisKeyPrefix.'
    },
    {
        name: 'process-env-outside-config',
        pattern:
            /\bprocess\s*(\?\.|\.)\s*env\b|\bprocess\s*\[\s*['"`]env['"`]\s*\]|\{[^}]*\benv\b[^}]*\}\s*=\s*process\b|\benv\b[^;]*from\s*['"](node:)?process['"]/,
        allowlist: new Set([
            'src/platform/config/dashboardDefaults.ts',
            'src/platform/config/envReader.ts',
            'src/platform/config/featureFlags.ts',
            'src/modules/identity-access/application/services/identityAccessGroupPolicy.service.ts',
            'src/platform/config/paths.ts',
            'src/platform/config/tuning.ts',
            // Readers outside config at 2026-11-02; the list only shrinks.
            'src/modules/places-dashboards/application/services/Frontend.ts',
            'src/modules/integrations/application/services/plugins/pluginLoader.ts',
            'src/platform/shared/secretCrypto.ts',
            'src/platform/shared/objectReaders.ts'
        ]),
        why: 'Settings are read in src/config only (refactor-0009); the allowlist only shrinks.',
        shrinkOnly: true
    },
    {
        name: 'redis-client-access',
        // Verified callers via grep at 2026-05-14. New entries must be
        // added by hand with a one-line justification — keep tight.
        pattern: /\bgetSharedRedis\s*\(|\bgetSharedPubSub\s*\(/,
        allowlist: new Set([
            // Ports + the shared registry — the abstraction layer itself.
            'src/platform/redis/ports.redis.ts',
            'src/platform/redis/ports.shared.ts',
            'src/platform/redis/streamClients.ts',
            'src/platform/redis/RedisClients.ts',
            'src/platform/redis/RedisPubSub.ts',
            'src/platform/redis/health.ts',
            'src/platform/redis/services/redisIngestLanes.service.ts',
            // health/streams endpoint inspects the live client.
            'src/platform/web/index.ts',
            // Stream-backed sinks predate the hex refactor.
            'src/platform/web/services/ws/webSessionStreamRegistry.service.ts',
            'src/modules/devices/application/services/status/StatusOverflowStream.ts',
            'src/modules/audit/application/services/AuditOverflowStream.ts',
            // em-sync buffer — same RedisStream sink shape as the two above.
            'src/modules/energy/application/services/device/emSyncStream.ts',
            // Authz cache adapter chose direct client over a port.
            'src/modules/identity-access/application/services/authz/runtime.ts',
            // Boot-time XLEN watchdog wiring — one getter call, not hot path.
            'src/app/boot/bootSteps.ts',
            // Redis adapter behind the AI assistant MCP ports.
            'src/modules/ai-assistant/application/services/ai/aiAssistantMcpRedisPorts.service.ts'
        ]),
        why: 'Raw Redis client access should go through a port/service in modules/redis/. New consumers: add a port + null/redis adapter, then update the allowlist if a legitimate exception exists.'
    },
    {
        name: 'runtime-redis-toggle',
        pattern: /\b(isRedisDisabled|setRedisDisabled)\s*\(/,
        allowlist: new Set(),
        why: 'Runtime FM_REDIS_DISABLED mutability was removed in the hexagonal refactor (commit dfd7df96). The toggle is boot-time only — restart with a different env to switch.'
    },
    {
        // process.env reads outside tuning.ts mean two callers can drift
        // on the same env var's parsing/default. tuning.ts is the single
        // source of truth. Secrets handlers are exempt — they touch
        // pre-encryption material that has no business living in a
        // strongly-typed tuning singleton.
        name: 'process-env-direct-read',
        pattern: /process\.env\.[A-Z][A-Z0-9_]+/,
        allowlist: new Set([
            // Boot config + env loader own the raw reads.
            'src/platform/config/tuning.ts',
            'src/platform/config/envReader.ts',
            'src/platform/config/index.ts',
            // Secrets read pre-encryption material directly.
            'src/platform/config/secrets.ts',
            'src/platform/shared/secretCrypto.ts',
            // JWT signing material (env-priority for JWT_SECRET; FM_JWT_KID_*
            // / FM_JWT_SECRET_PREVIOUS for the rotation slot). Hot-readable
            // so ops can flip kid mid-process during a rotation window.
            'src/modules/identity-access/application/services/user/index.ts',
            'src/modules/identity-access/application/services/user/signers.ts',
            // node:cluster / node-process intrinsics callers.
            'src/app.ts',
            'src/platform/observability/Observability.ts',
            // Plugin host forwards arbitrary env to user plugins.
            'src/modules/integrations/application/services/plugins/workers.ts',
            // Test-mode gating reads its own boolean directly.
            'src/platform/web/ws/sessionStreamRegistry.ts',
            // queryHandler is imported by test files that DI a fake
            // EnergyRepository — pulling tuning here would force
            // FM_API_CONTRACT_VERSION on every test.
            'src/modules/energy/application/services/energy/queryHandler.ts'
        ]),
        why: 'env vars must be read via tuning.ts so default values + boolean parsing live in one place. New consumers: add a field to TuningConfig + envReader call, then import {tuning}.'
    },
    {
        // Anyone calling pg directly bypasses connection pooling, query
        // logging, retry/timeout, and the test-mode mocks in
        // PostgresProvider.
        name: 'pg-direct-query',
        pattern: /\bnew Pool\s*\(|\bpg\.Client\s*\(|\bpg\.connect\s*\(/,
        allowlist: new Set(['src/platform/database/PostgresProvider.ts']),
        why: 'Raw pg driver access should go through PostgresProvider so connection pooling, query timing, error mapping, and retries stay consistent.'
    }
];

function walk(dir: string, out: string[]): void {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules') continue;
            // Module test folders are test code, like backend/test.
            if (e.name === 'test' && p.includes(`${path.sep}src${path.sep}`))
                continue;
            walk(p, out);
        } else if (p.endsWith('.ts') && !p.endsWith('.d.ts')) {
            out.push(p);
        }
    }
}

export function audit(
    source: string,
    relPath: string,
    rules: Rule[]
): Violation[] {
    const out: Violation[] = [];
    const lines = source.split('\n');
    for (const rule of rules) {
        if (rule.allowlist.has(relPath)) continue;
        for (let i = 0; i < lines.length; i++) {
            const code = lines[i].replace(/\/\/.*$/, '');
            if (rule.pattern.test(code)) {
                out.push({
                    rule: rule.name,
                    file: relPath,
                    line: i + 1,
                    text: lines[i].trim(),
                    why: rule.why
                });
            }
        }
    }
    return out;
}

export function staleAllowlistEntries(
    rules: Rule[],
    sources: ReadonlyMap<string, string>
): StaleEntry[] {
    const stale: StaleEntry[] = [];
    for (const rule of rules) {
        if (!rule.shrinkOnly) continue;
        const unlisted = {...rule, allowlist: new Set<string>()};
        for (const file of rule.allowlist) {
            const source = sources.get(file);
            if (
                source === undefined ||
                audit(source, file, [unlisted]).length === 0
            )
                stale.push({rule: rule.name, file});
        }
    }
    return stale;
}

function main(): void {
    const cwd = process.cwd();
    const files: string[] = [];
    for (const r of ROOTS) walk(path.join(cwd, r), files);
    const violations: Violation[] = [];
    const sources = new Map<string, string>();
    for (const f of files) {
        const rel = path.relative(cwd, f);
        const source = fs.readFileSync(f, 'utf8');
        sources.set(rel, source);
        violations.push(...audit(source, rel, RULES));
    }
    const conventions = conventionFindings(cwd);
    for (const c of conventions) {
        console.log(`[FAIL] ${c.rule}: ${c.file}:${c.line}: ${c.text}`);
    }
    if (conventions.length > 0) process.exit(1);
    const stale = staleAllowlistEntries(RULES, sources);
    for (const s of stale) {
        console.log(
            `[FAIL] ${s.rule}: ${s.file} is allowlisted but no longer matches; remove it from the allowlist.`
        );
    }
    if (stale.length > 0) process.exit(1);
    if (violations.length === 0) {
        console.log(
            `[PASS] ${RULES.length} architectural invariants — no violations (${files.length} files scanned).`
        );
        return;
    }
    const byRule = new Map<string, Violation[]>();
    for (const v of violations) {
        const list = byRule.get(v.rule) ?? [];
        list.push(v);
        byRule.set(v.rule, list);
    }
    console.log(
        `[FAIL] ${violations.length} architectural-invariant violation(s):`
    );
    for (const [ruleName, vs] of byRule) {
        const rule = RULES.find((r) => r.name === ruleName);
        console.log(`\n  Rule: ${ruleName}`);
        console.log(`  Why:  ${rule?.why ?? ''}`);
        for (const v of vs) {
            console.log(`    ${v.file}:${v.line}: ${v.text}`);
        }
    }
    process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main();
}
