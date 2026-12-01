import {type IrCatalogRemote, type IrLibraryEntry} from '@contracts/irlibrary';
import {toIso} from '@platform/rpc/utils/pgRows';
import {DomainError} from '@platform/shared/errors/domainError';
import {isPlainObject} from '@platform/shared/utils/isPlainObject';

import type {
    CatalogRemote,
    ImportSkip,
    ParsedImport,
    ParsedIrCode
} from '../types/integrationsIrLibrary.types';
import type {EntryRow} from '../types/integrationsIrLibraryIrLibrary.types';

// Matches the name VARCHAR(128) column; over-long import names are reported as skips, never truncated.
const ENTRY_NAME_MAX_LEN = 128;

export function rowToEntry(row: EntryRow): IrLibraryEntry {
    return {
        // BIGSERIAL comes back as string from pg; coerce for the wire.
        id: Number(row.id),
        organizationId: row.organization_id,
        name: row.name,
        brand: row.brand,
        deviceType: row.device_type,
        protocol: row.protocol,
        payload: row.payload ?? {},
        source: row.source,
        sourceDetail: row.source_detail,
        createdBy: row.created_by,
        createdAt: toIso(row.created_at) ?? '',
        updatedAt: toIso(row.updated_at)
    };
}

// Over-long names become reported skips: loud, never truncated.
export function dropOversizedNames(parsed: ParsedImport): {
    codes: ParsedIrCode[];
    skipped: ImportSkip[];
} {
    const skipped = [...parsed.skipped];
    const codes = parsed.codes.filter((code) => {
        if (code.name.length <= ENTRY_NAME_MAX_LEN) return true;
        skipped.push({
            line: 0,
            reason: `code "${code.name.slice(0, 40)}…" name exceeds ${ENTRY_NAME_MAX_LEN} chars`
        });
        return false;
    });
    return {codes, skipped};
}

// A missing or corrupt bundled pack is a deployment defect: OperationFailed with the cause, not the caller's fault.
export function catalogOrThrow<T>(read: () => T): T {
    try {
        return read();
    } catch (err: unknown) {
        throw DomainError.operationFailed('ir catalog read', err);
    }
}

export function toWireCatalogRemote(remote: CatalogRemote): IrCatalogRemote {
    return {
        id: remote.id,
        name: remote.name,
        brand: remote.brand,
        deviceType: remote.deviceType,
        codeCount: remote.codeCount,
        protocols: remote.protocols,
        sourceRepo: remote.sourceRepo,
        sourcePath: remote.sourcePath,
        license: remote.license
    };
}

// IR.AddDevice response is undocumented: accept two spellings of a component id, else fail loud, never guess.
export function extractIrDeviceId(response: unknown): number | null {
    if (!isPlainObject(response)) return null;
    const direct = (response as {id?: unknown}).id;
    if (typeof direct === 'number' && Number.isInteger(direct)) return direct;
    const nested = (response as {irdevice?: {id?: unknown}}).irdevice;
    if (
        isPlainObject(nested) &&
        typeof nested.id === 'number' &&
        Number.isInteger(nested.id)
    ) {
        return nested.id;
    }
    return null;
}
