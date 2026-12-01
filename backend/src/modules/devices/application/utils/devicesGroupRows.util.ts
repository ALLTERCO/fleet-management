// Reads the database rows of the device group lookups into typed values; any malformed row is one stable error.
import type {
    DeviceGroup,
    DeviceGroupMapRow,
    DeviceGroupsLookup
} from '../types/devicesGroup.types';

export function invalidResponse(): Error {
    return Object.assign(new Error('Invalid device group lookup response'), {
        code: 'DEVICE_GROUPS_INVALID_RESPONSE'
    });
}

// Devices with the same groups share one array, which keeps a large map small.
export function parseMapRows(rows: unknown): DeviceGroupMapRow[] {
    if (!Array.isArray(rows)) throw invalidResponse();
    const shared = new Map<string, DeviceGroup[]>();
    return rows.map((row) => {
        if (
            !Number.isSafeInteger(row?.device_id) ||
            row.device_id <= 0 ||
            typeof row.external_id !== 'string'
        ) {
            throw invalidResponse();
        }
        const groups = parseGroups(row.groups);
        const key = JSON.stringify(groups);
        if (!shared.has(key)) shared.set(key, groups);
        return {
            deviceId: row.device_id,
            externalId: row.external_id,
            groups: shared.get(key) as DeviceGroup[]
        };
    });
}

export function parseBatchRows(
    rows: unknown,
    externalIds: readonly string[]
): Map<string, DeviceGroupsLookup> {
    const requested = new Set(externalIds);
    const result = new Map<string, DeviceGroupsLookup>();
    if (!Array.isArray(rows)) throw invalidResponse();
    for (const row of rows) {
        const id = row?.external_id;
        if (!requested.has(id) || result.has(id)) throw invalidResponse();
        result.set(id, parseBatchRow(row));
    }
    return result;
}

export function parseBatchRow(row: {
    resolved?: unknown;
    groups?: unknown;
}): DeviceGroupsLookup {
    if (row.resolved === false) return {found: false};
    if (row.resolved !== true) throw invalidResponse();
    return {found: true, groups: parseGroups(row.groups)};
}

export function parseGroups(groups: unknown): DeviceGroup[] {
    if (!Array.isArray(groups)) throw invalidResponse();
    return groups.map((group) => {
        if (
            !Number.isSafeInteger(group?.id) ||
            typeof group.name !== 'string'
        ) {
            throw invalidResponse();
        }
        return {id: group.id, name: group.name};
    });
}

export function nextPageStart(
    page: readonly DeviceGroupMapRow[],
    after: number | null
): number {
    const last = page[page.length - 1].deviceId;
    if (after !== null && last <= after) throw invalidResponse();
    return last;
}
