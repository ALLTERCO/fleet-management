// Per-module baseline of legacy convention findings, like ESLint bulk
// suppressions: one sorted JSON list of finding keys (see knownKey) per
// module under baseline/. The baseline only shrinks; growing it needs
// --allow-grow, which is for enrolling a new module only.
// A function-size entry is a ceiling, not an exact length: see keyIdentity.

import * as fs from 'node:fs';
import * as path from 'node:path';

export const BASELINE_DIR = path.join(__dirname, 'baseline');

/** The command that prunes the baseline; stale-entry messages name it. */
export const BASELINE_COMMAND =
    'npx tsx scripts/lint-architecture-baseline.ts (in backend/)';

/** Lines a baselined long function may grow over its recorded length before it is a new finding. */
export const FUNCTION_GROWTH_TOLERANCE = 10;

const FUNCTION_SIZE_KEY = /^(function-size\|.*) (\d+) lines$/s;

/** What a key is matched by: a function-size key without its line count (kept as lines), any other key whole. */
export function keyIdentity(key: string): {identity: string; lines?: number} {
    const sized = FUNCTION_SIZE_KEY.exec(key);
    return sized
        ? {identity: sized[1], lines: Number(sized[2])}
        : {identity: key};
}

/** A module that can own baseline entries: its folders and its adapter file prefix. */
export interface BaselineOwner {
    name: string;
    dirs: readonly string[];
    adapterPrefix: string;
}

export function baselineFile(dir: string, module: string): string {
    return path.join(dir, `${module.split('/').join('.')}.json`);
}

/** Every baseline entry, keyed like knownKey, mapped to its module. */
export function readBaseline(dir: string): Record<string, string> {
    const known: Record<string, string> = {};
    if (!fs.existsSync(dir)) return known;
    for (const name of fs.readdirSync(dir).sort()) {
        if (!name.endsWith('.json')) continue;
        const module = name.slice(0, -'.json'.length).split('.').join('/');
        const keys: unknown = JSON.parse(
            fs.readFileSync(path.join(dir, name), 'utf8')
        );
        if (
            !Array.isArray(keys) ||
            !keys.every((k): k is string => typeof k === 'string')
        )
            throw new Error(`${name}: a baseline is a JSON list of strings`);
        for (const key of keys) {
            if (known[key] !== undefined)
                throw new Error(`${key} is in two baselines`);
            known[key] = module;
        }
    }
    return known;
}

/** Loaded once so the refactor kit can drop stale entries before it reruns the lint. */
export const CONVENTION_BASELINE: Record<string, string> =
    readBaseline(BASELINE_DIR);

function camel(name: string): string {
    return name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
}

export function baselineOwners(
    enrolled: readonly string[],
    platform: readonly {area: string; name: string}[]
): BaselineOwner[] {
    const owner = (name: string, dirs: string[]): BaselineOwner => ({
        name,
        dirs,
        adapterPrefix: camel(name.split('/').pop() ?? name)
    });
    return [
        ...enrolled.map((m) => owner(m, [`src/modules/${m}/`])),
        ...platform.map((p) =>
            owner(p.name, [`src/platform/${p.area}/`, `src/modules/${p.name}/`])
        )
    ];
}

/** The module a finding key belongs to: by file, then by imported path, then by adapter name. */
export function ownerOfKey(
    key: string,
    owners: readonly BaselineOwner[]
): string | undefined {
    const [, file = '', ...rest] = key.split('|');
    const text = rest.join('|');
    const byDir = (p: string): string | undefined =>
        owners
            .flatMap((o) =>
                o.dirs.filter((d) => p.startsWith(d)).map((d) => ({o, d}))
            )
            .sort((a, b) => b.d.length - a.d.length)[0]?.o.name;
    const adapter = /^src\/app\/adapters\/([^/]+)$/.exec(file)?.[1];
    const byAdapter =
        adapter === undefined
            ? undefined
            : owners
                  .filter((o) =>
                      new RegExp(`^${o.adapterPrefix}[A-Z.]`).test(adapter)
                  )
                  .sort(
                      (a, b) => b.adapterPrefix.length - a.adapterPrefix.length
                  )[0]?.name;
    return byDir(file) ?? byDir(`${text}/`) ?? byAdapter;
}

export interface BaselinePlan {
    /** module -> sorted keys it keeps */
    modules: Record<string, string[]>;
    pruned: string[];
    added: string[];
    /** current findings the baseline may not take: new ones without --allow-grow, or ones no module owns */
    refused: string[];
}

interface SizedKey {
    key: string;
    lines: number;
}

/** Keys grouped by identity, longest recorded function first. */
function byIdentity(keys: Iterable<string>): Map<string, SizedKey[]> {
    const groups = new Map<string, SizedKey[]>();
    for (const key of keys) {
        const {identity, lines = 0} = keyIdentity(key);
        const group = groups.get(identity) ?? [];
        group.push({key, lines});
        groups.set(identity, group);
    }
    for (const group of groups.values())
        group.sort((a, b) => b.lines - a.lines || a.key.localeCompare(b.key));
    return groups;
}

/**
 * The next baseline from the current finding keys; without allowGrow it can
 * only drop entries or lower a function-size entry to a shorter length. A
 * function inside its growth tolerance keeps the recorded key, so a pin never rises.
 */
export function planBaseline(
    current: readonly string[],
    known: Readonly<Record<string, string>>,
    owners: readonly BaselineOwner[],
    allowGrow: boolean
): BaselinePlan {
    const recorded = byIdentity(Object.keys(known));
    const present = byIdentity(new Set(current));
    const plan: BaselinePlan = {
        modules: {},
        pruned: [],
        added: [],
        refused: []
    };
    const keep = (module: string, key: string): void => {
        plan.modules[module] ??= [];
        plan.modules[module].push(key);
    };
    const replace = (module: string, from: string, to: string): void => {
        keep(module, to);
        plan.pruned.push(from);
        plan.added.push(to);
    };
    for (const identity of new Set([...recorded.keys(), ...present.keys()])) {
        const was = recorded.get(identity) ?? [];
        const now = present.get(identity) ?? [];
        const ceiling = (was[0]?.lines ?? 0) + FUNCTION_GROWTH_TOLERANCE;
        for (let i = 0; i < Math.max(was.length, now.length); i++) {
            const old = was.at(i);
            const cur = now.at(i);
            if (cur === undefined) {
                if (old !== undefined) plan.pruned.push(old.key);
            } else if (old === undefined) {
                const owner = allowGrow
                    ? ownerOfKey(cur.key, owners)
                    : undefined;
                if (owner === undefined) plan.refused.push(cur.key);
                else {
                    keep(owner, cur.key);
                    plan.added.push(cur.key);
                }
            } else if (cur.lines < old.lines)
                replace(known[old.key], old.key, cur.key);
            else if (cur.lines <= ceiling) keep(known[old.key], old.key);
            else if (allowGrow) replace(known[old.key], old.key, cur.key);
            else {
                keep(known[old.key], old.key);
                plan.refused.push(cur.key);
            }
        }
    }
    for (const keys of Object.values(plan.modules)) keys.sort();
    plan.pruned.sort();
    plan.added.sort();
    plan.refused.sort();
    return plan;
}

/** Writes one file per module with entries and removes the files of modules left with none. */
export function writeBaseline(dir: string, plan: BaselinePlan): void {
    fs.mkdirSync(dir, {recursive: true});
    const wanted = new Set<string>();
    for (const [module, keys] of Object.entries(plan.modules)) {
        const file = baselineFile(dir, module);
        wanted.add(path.basename(file));
        fs.writeFileSync(file, `${JSON.stringify(keys, null, 4)}\n`);
    }
    for (const name of fs.readdirSync(dir))
        if (name.endsWith('.json') && !wanted.has(name))
            fs.rmSync(path.join(dir, name));
}
