// Reads situation lookup rows into grouped shapes; fields pinned to the API contract by tests

import type {shelly_presence_t} from '@platform/rpc/types';
import type {
    SituationAlert,
    SituationDevice
} from '../../types/aiAssistantSituationRows.types';

export function rowsOf(value: unknown): Record<string, unknown>[] {
    if (Array.isArray(value)) return value as Record<string, unknown>[];
    const items = (value as {items?: unknown})?.items;
    return Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
}

// Unknown values become unknown, not offline; guessing offline sends someone out for nothing
function readPresence(value: unknown): shelly_presence_t | 'unknown' {
    const text = String(value ?? '').toLowerCase();
    return text === 'online' || text === 'offline' || text === 'pending'
        ? (text as shelly_presence_t)
        : 'unknown';
}

export function optionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function readDevices(
    rows: Record<string, unknown>[]
): SituationDevice[] {
    return rows
        .map((row) => {
            // The name is on `info`, not top level. A raw id is not an answer.
            const info = (row.info ?? {}) as Record<string, unknown>;
            const locationId = Number(row.locationId);
            return {
                externalId: String(row.shellyID ?? ''),
                name: optionalString(info.name) ?? optionalString(row.name),
                ...(Number.isFinite(locationId) ? {locationId} : {}),
                presence: readPresence(row.presence)
            };
        })
        .filter((device) => device.externalId);
}

export function readAlerts(rows: Record<string, unknown>[]): SituationAlert[] {
    return rows.map((row) => {
        const source = (row.source ?? {}) as Record<string, unknown>;
        const id = Number(row.id);
        return {
            ...(Number.isFinite(id) ? {id} : {}),
            severity: optionalString(row.severity),
            title: optionalString(row.title),
            subjectId: optionalString(source.subjectId),
            ruleKind: optionalString(row.ruleKind)
        };
    });
}
