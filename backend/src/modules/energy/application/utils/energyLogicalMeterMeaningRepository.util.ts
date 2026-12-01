import {createHash} from 'node:crypto';

import type {
    EnergyListLogicalMeterMeaningReviewQueueResponse,
    EnergyLogicalMeterMeaning,
    EnergyLogicalMeterMeaningEvidence,
    EnergyMeterRole
} from '@contracts/energy';
import type {
    MeaningRow,
    ReviewQueueRow
} from '../types/energyLogicalMeterMeaningRepositoryRepositories.types';

export const DEFAULT_PAGE_SIZE = 50;

export const IMPACT_ID_LIMIT = 50;

export function mapMeaning(row: MeaningRow): EnergyLogicalMeterMeaning {
    return {
        meterId: Number(row.meter_id),
        revision: Number(row.revision),
        effectiveFrom: nullableUtcString(row.effective_from),
        effectiveTo: nullableUtcString(row.effective_to),
        role: row.role,
        kindId: row.kind_id ?? null
    };
}

export function mapReviewQueueRow(
    row: ReviewQueueRow
): EnergyListLogicalMeterMeaningReviewQueueResponse['items'][number] {
    const suggestedRole = roleSuggestion(row);
    const evidence = meaningEvidence(row, suggestedRole);
    return {
        meterId: Number(row.meter_id),
        name: row.name,
        utilityType: row.utility_type,
        current: mapMeaning(row),
        suggestion: {
            role: suggestedRole,
            kindId: row.kind_id ?? null,
            confidence: Number(row.confidence),
            evidence,
            reasonCodes: meaningReasonCodes(row, evidence)
        }
    };
}

function roleSuggestion(row: ReviewQueueRow): EnergyMeterRole {
    if (row.utility_type !== 'electric') return row.role;
    if (row.energy_source === 'solar') return 'pv';
    if (row.energy_source === 'battery') return 'battery';
    const name = row.name.toLowerCase();
    if (/\b(solar|pv)\b/.test(name)) return 'pv';
    if (/\b(battery|bess)\b/.test(name)) return 'battery';
    if (/\b(grid|main|service)\b/.test(name)) return 'grid';
    if (/\b(ev|charger|charging)\b/.test(name)) return 'ev_charge';
    return row.role;
}

function meaningEvidence(
    row: ReviewQueueRow,
    suggestedRole: EnergyMeterRole
): EnergyLogicalMeterMeaningEvidence[] {
    const evidence: EnergyLogicalMeterMeaningEvidence[] = [
        {code: 'declared_role', detail: row.role}
    ];
    if (row.kind_id == null) {
        evidence.push({code: 'missing_end_use', detail: 'kindId is not set'});
    }
    if (row.role === 'aux') {
        evidence.push({code: 'generic_aux_role', detail: 'role is aux'});
    }
    if (row.energy_source) {
        evidence.push({code: 'energy_source', detail: row.energy_source});
    }
    for (const domain of stringArray(row.point_domains).slice(0, 3)) {
        evidence.push({code: 'point_domain', detail: domain});
    }
    for (const tag of stringArray(row.point_tags).slice(0, 3)) {
        evidence.push({code: 'point_tag', detail: tag});
    }
    if (arrayValue(row.topology).length > 0) {
        evidence.push({
            code: 'topology_connection',
            detail: `${arrayValue(row.topology).length} connection(s)`
        });
    }
    if (suggestedRole !== row.role) {
        evidence.push({code: 'name_keyword', detail: row.name});
    }
    return evidence.slice(0, 12);
}

function meaningReasonCodes(
    row: ReviewQueueRow,
    evidence: readonly EnergyLogicalMeterMeaningEvidence[]
): EnergyListLogicalMeterMeaningReviewQueueResponse['items'][number]['suggestion']['reasonCodes'] {
    const reasons: EnergyListLogicalMeterMeaningReviewQueueResponse['items'][number]['suggestion']['reasonCodes'] =
        [];
    if (row.kind_id == null) reasons.push('end_use_unclassified');
    if (row.role === 'aux') reasons.push('role_requires_review');
    if (evidence.some((item) => item.code === 'topology_connection')) {
        reasons.push('role_supported_by_topology');
    }
    if (row.energy_source) reasons.push('role_supported_by_source');
    if (evidence.some((item) => item.code === 'point_domain')) {
        reasons.push('role_supported_by_measurement');
    }
    if (evidence.some((item) => item.code === 'name_keyword')) {
        reasons.push('weak_name_only_evidence');
    }
    return reasons;
}

export function impactSetFingerprint(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function emptySetFingerprint(): string {
    return createHash('sha256').update('').digest('hex');
}

function nullableUtcString(value: unknown): string | null {
    if (value == null || String(value) === '-infinity') return null;
    return utcString(value);
}

export function utcString(value: unknown): string {
    const date = value instanceof Date ? value : new Date(String(value));
    if (!Number.isFinite(date.getTime())) {
        throw new Error('logical-meter meaning timestamp is invalid');
    }
    return date.toISOString();
}

function arrayValue(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function stringArray(value: unknown): string[] {
    return arrayValue(value).filter(
        (item): item is string => typeof item === 'string'
    );
}
