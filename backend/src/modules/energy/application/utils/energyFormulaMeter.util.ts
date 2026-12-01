// Combines physical meters' rows; a missing or nested ref throws, never a silent zero
import {DomainError} from '@platform/shared/errors/domainError';

import type {EnergyLogicalMeter, EnergyQueryRow} from '@contracts/energy';

// Throws on a missing or nested ref
export function resolveFormulaReferences(
    formulas: readonly EnergyLogicalMeter[],
    all: readonly EnergyLogicalMeter[]
): EnergyLogicalMeter[] {
    const byId = new Map(all.map((m) => [m.id, m]));
    const refs = new Map<number, EnergyLogicalMeter>();
    for (const f of formulas) {
        for (const term of f.virtualFormula?.terms ?? []) {
            const ref = byId.get(term.meterId);
            if (!ref) {
                throw DomainError.invalidParams(
                    `formula meter ${f.id} references meter ${term.meterId}, which does not exist in your organization`
                );
            }
            if (ref.aggregationMode === 'formula') {
                throw DomainError.invalidParams(
                    `formula meter ${f.id} references another formula meter ${ref.id}; nested formulas are not supported yet`
                );
            }
            refs.set(ref.id, ref);
        }
    }
    return [...refs.values()];
}

// An unreadable referenced device makes a term partial: fail loud, never undercount a bill
export function assertFormulaInputsAccessible(
    referenced: readonly EnergyLogicalMeter[],
    allowedDeviceIds: ReadonlySet<number>,
    tags: readonly string[]
): void {
    const tagSet = new Set(tags);
    for (const m of referenced) {
        for (const p of m.points) {
            if (tagSet.has(p.tag) && !allowedDeviceIds.has(p.deviceId)) {
                throw new DomainError('PermissionDenied');
            }
        }
    }
}

// Value is the sum of sign x share x referencedValue; a missing reference contributes 0
export function evaluateFormulaMeters(
    formulas: readonly EnergyLogicalMeter[],
    physicalRows: readonly EnergyQueryRow[]
): EnergyQueryRow[] {
    const byKey = new Map<string, number>();
    const bucketTags = new Set<string>();
    for (const r of physicalRows) {
        byKey.set(`${r.meterId}|${r.bucket}|${r.tag}`, r.value);
        bucketTags.add(`${r.bucket}|${r.tag}`);
    }

    const out: EnergyQueryRow[] = [];
    for (const f of formulas) {
        const terms = f.virtualFormula?.terms ?? [];
        const slots = bucketTagsForTerms(terms, physicalRows);
        for (const bt of slots) {
            const [bucket, tag] = splitBucketTag(bt);
            let value = 0;
            for (const term of terms) {
                const v = byKey.get(`${term.meterId}|${bt}`);
                if (v === undefined) continue;
                value += term.sign * (term.share ?? 1) * v;
            }
            out.push({
                bucket,
                meterId: f.id,
                device: 0,
                shellyID: null,
                tag: tag as EnergyQueryRow['tag'],
                // Logical meters aggregate electric energy — ac_mains.
                domain: 'ac_mains',
                value
            });
        }
    }
    return out;
}

// The (bucket, tag) slots a formula must emit: every slot any of its referenced meters has data in.
function bucketTagsForTerms(
    terms: readonly {meterId: number}[],
    physicalRows: readonly EnergyQueryRow[]
): Set<string> {
    const wanted = new Set(terms.map((t) => t.meterId));
    const slots = new Set<string>();
    for (const r of physicalRows) {
        if (wanted.has(r.meterId ?? -1)) slots.add(`${r.bucket}|${r.tag}`);
    }
    return slots;
}

// Bucket ISO strings contain no '|', so the last segment is the tag.
function splitBucketTag(key: string): [string, string] {
    const i = key.lastIndexOf('|');
    return [key.slice(0, i), key.slice(i + 1)];
}
