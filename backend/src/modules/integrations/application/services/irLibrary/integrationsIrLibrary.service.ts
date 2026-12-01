// BR2 firmware does not document the IRCode write shape, so PushToDevice is hardware-pending by design.

import {
    IR_LIBRARY_IMPORT_MAX_ENTRIES,
    IRLIBRARY_DELETE_PARAMS,
    IRLIBRARY_UPDATE_PARAMS,
    type IrLibraryEntry,
    type IrLibrarySource
} from '@contracts/irlibrary';
import {
    IrlibraryCatalogListParamsDto,
    IrlibraryImportCatalogParamsDto,
    IrlibraryImportFileParamsDto,
    IrlibraryListParamsDto,
    IrlibraryPushToDeviceParamsDto,
    IrlibrarySaveParamsDto
} from '@contracts/irlibrary.params.dto';
import {DevicesDeviceRpcFacade} from '@modules/devices/public/facade/devices.deviceRpc.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import {
    buildListResponse,
    paginateAndBuild
} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';
import {isPlainObject} from '@platform/shared/utils/isPlainObject';

import {
    catalogOrThrow,
    dropOversizedNames,
    extractIrDeviceId,
    rowToEntry,
    toWireCatalogRemote
} from '../../utils/integrationsIrLibrary.util';
import {IrCatalog} from './irCatalog';
import {IrImportParseError} from './irImportParseError';
import {parseImportFile} from './parseImportFile';

import type {Caller} from '@platform/rpc/Caller';
import type {
    CatalogRemote,
    ImportSkip,
    ParsedImport,
    ParsedIrCode
} from '../../types/integrationsIrLibrary.types';
import type {EntryRow} from '../../types/integrationsIrLibraryIrLibrary.types';

type ListRow = Partial<EntryRow> & {total_count?: number | string};
const SOURCE_DETAIL_MAX_LEN = 250;
// Matches the List default page size.
const CATALOG_DEFAULT_LIMIT = 100;

function parseOrThrow(filename: string, content: string): ParsedImport {
    try {
        return parseImportFile(filename, content);
    } catch (err: unknown) {
        if (err instanceof IrImportParseError) {
            throw DomainError.invalidParams(err.message);
        }
        throw err;
    }
}

interface ImportBatchArgs {
    orgId: string;
    entries: Array<{
        name: string;
        brand: string | null;
        deviceType: string | null;
        protocol: string | null;
        payload: Record<string, unknown>;
    }>;
    source: IrLibrarySource;
    sourceDetail: string;
    createdBy: string | null;
}

async function importBatch(args: ImportBatchArgs): Promise<EntryRow[]> {
    const result = await callMethod('fm.fn_ir_library_import_batch', {
        p_organization_id: args.orgId,
        // Arrays go over as JSON text: node-pg would render a JS array as a PG array literal, not jsonb.
        p_entries: JSON.stringify(args.entries),
        p_source: args.source,
        p_source_detail: args.sourceDetail.slice(0, SOURCE_DETAIL_MAX_LEN),
        p_created_by: args.createdBy
    });
    return (result?.rows ?? []) as EntryRow[];
}

// Bundled content failing the standard parser is a pack defect: OperationFailed, never InvalidParams.
function parseCatalogRemote(remote: CatalogRemote): ParsedImport {
    let parsed: ParsedImport;
    try {
        parsed = parseImportFile(remote.sourcePath, remote.content);
    } catch (err: unknown) {
        if (err instanceof IrImportParseError) {
            throw DomainError.operationFailed(
                `ir catalog remote ${remote.id}`,
                err
            );
        }
        throw err;
    }
    if (
        parsed.codes.length === 0 ||
        parsed.codes.length > IR_LIBRARY_IMPORT_MAX_ENTRIES
    ) {
        throw DomainError.operationFailed(
            `ir catalog remote ${remote.id}`,
            new Error(`bundled pack yields ${parsed.codes.length} codes`)
        );
    }
    return parsed;
}

// Catalog imports reuse the Flipper path; provenance keeps the upstream file path so every code stays traceable.
async function storeCatalogRemote(args: {
    orgId: string;
    remote: CatalogRemote;
    codes: ParsedIrCode[];
    createdBy: string | null;
}): Promise<EntryRow[]> {
    const entries = args.codes.map((code) => ({
        name: code.name,
        brand: args.remote.brand,
        deviceType: args.remote.deviceType,
        protocol: code.protocol,
        payload: code.payload
    }));
    try {
        return await importBatch({
            orgId: args.orgId,
            entries,
            source: 'import_flipper',
            sourceDetail: `catalog:${args.remote.sourcePath}`,
            createdBy: args.createdBy
        });
    } catch (err: unknown) {
        throw translatePgError(err, 'irlibrary catalog import');
    }
}

/** The org-level IR code library: list, save, update, delete, file and catalog import, push to a device. */
@Injectable()
export class IntegrationsIrLibraryService {
    constructor(
        private readonly catalog: IrCatalog,
        private readonly identityAccess: IdentityAccessFacade,
        private readonly deviceRpc: DevicesDeviceRpcFacade
    ) {}

    async list(p: IrlibraryListParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        const limit = p.limit ?? 100;
        const offset = p.offset ?? 0;

        const result = await callMethod('fm.fn_ir_library_list', {
            p_organization_id: orgId,
            p_query: p.query ?? null,
            p_brand: p.brand ?? null,
            p_device_type: p.deviceType ?? null,
            p_source: p.source ?? null,
            p_limit: limit,
            p_offset: offset
        });
        const rows = (result?.rows ?? []) as ListRow[];
        const total = rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0;
        const items: IrLibraryEntry[] = [];
        for (const r of rows) {
            if (r.id == null) continue;
            items.push(rowToEntry(r as EntryRow));
        }
        return buildListResponse(items, total, limit, offset);
    }

    async save(
        p: IrlibrarySaveParamsDto,
        sender: Caller
    ): Promise<IrLibraryEntry> {
        const orgId = requireOrganizationId(sender, p);

        let entry: IrLibraryEntry | null;
        try {
            const result = await callMethod('fm.fn_ir_library_save', {
                p_organization_id: orgId,
                p_name: p.name.trim(),
                p_brand: p.brand ?? null,
                p_device_type: p.deviceType ?? null,
                p_protocol: p.protocol ?? null,
                p_payload: p.payload,
                p_source: p.source ?? 'manual',
                p_source_detail: p.sourceDetail ?? null,
                p_created_by: sender.getUser()?.username ?? null
            });
            const row = result?.rows?.[0] as EntryRow | undefined;
            entry = row ? rowToEntry(row) : null;
        } catch (err: unknown) {
            throw translatePgError(err, 'irlibrary save');
        }
        if (!entry) throw DomainError.operationFailed('irlibrary save');
        return entry;
    }

    async update(params: unknown, sender: Caller): Promise<IrLibraryEntry> {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'configurations',
            'update'
        );
        const p = validateOrThrow<{
            organizationId?: string;
            id: number;
            patch: {
                name?: string;
                brand?: string | null;
                deviceType?: string | null;
                protocol?: string | null;
                payload?: Record<string, unknown>;
            };
        }>(params, IRLIBRARY_UPDATE_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        const patch = p.patch ?? {};

        let entry: IrLibraryEntry | null;
        try {
            const result = await callMethod('fm.fn_ir_library_update', {
                p_organization_id: orgId,
                p_id: p.id,
                p_name: patch.name?.trim() ?? null,
                p_brand: patch.brand ?? null,
                p_clear_brand: patch.brand === null,
                p_device_type: patch.deviceType ?? null,
                p_clear_device_type: patch.deviceType === null,
                p_protocol: patch.protocol ?? null,
                p_clear_protocol: patch.protocol === null,
                p_payload: patch.payload ?? null
            });
            const row = result?.rows?.[0] as EntryRow | undefined;
            entry = row ? rowToEntry(row) : null;
        } catch (err: unknown) {
            throw translatePgError(err, 'irlibrary update');
        }
        if (!entry) throw DomainError.notFound('irlibrary entry', p.id);
        return entry;
    }

    async delete(
        params: unknown,
        sender: Caller
    ): Promise<{deleted: boolean; id: number}> {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'configurations',
            'delete'
        );
        const p = validateOrThrow<{organizationId?: string; id: number}>(
            params,
            IRLIBRARY_DELETE_PARAMS
        );
        const orgId = requireOrganizationId(sender, p);

        try {
            const result = await callMethod('fm.fn_ir_library_delete', {
                p_organization_id: orgId,
                p_id: p.id
            });
            const row = result?.rows?.[0] as {id: number} | undefined;
            return {deleted: row?.id != null, id: p.id};
        } catch (err: unknown) {
            throw translatePgError(err, 'irlibrary delete');
        }
    }

    async importFile(p: IrlibraryImportFileParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);

        const parsed = parseOrThrow(p.filename, p.content);
        const {codes, skipped} = dropOversizedNames(parsed);
        if (codes.length === 0) {
            throw DomainError.invalidParams(
                `no importable IR codes found in "${p.filename}"`
            );
        }
        if (codes.length > IR_LIBRARY_IMPORT_MAX_ENTRIES) {
            throw DomainError.invalidParams(
                `file contains ${codes.length} codes; the import cap is ${IR_LIBRARY_IMPORT_MAX_ENTRIES}`
            );
        }
        if (p.dryRun) {
            return {
                format: parsed.format,
                parsed: codes.length,
                imported: 0,
                skipped,
                dryRun: true,
                preview: codes
            };
        }

        const source =
            parsed.format === 'irdb_csv' ? 'import_irdb' : 'import_flipper';
        const entries = codes.map((code) => ({
            name: code.name,
            brand: p.brand ?? null,
            deviceType: p.deviceType ?? null,
            protocol: code.protocol,
            payload: code.payload
        }));
        try {
            const rows = await importBatch({
                orgId,
                entries,
                source,
                sourceDetail: p.filename,
                createdBy: sender.getUser()?.username ?? null
            });
            return {
                format: parsed.format,
                parsed: codes.length,
                imported: rows.length,
                skipped,
                dryRun: false,
                entries: rows.map(rowToEntry)
            };
        } catch (err: unknown) {
            throw translatePgError(err, 'irlibrary import');
        }
    }

    async catalogList(p: IrlibraryCatalogListParamsDto) {
        const remotes = catalogOrThrow(() => this.catalog.searchCatalog(p));
        return paginateAndBuild(
            remotes.map(toWireCatalogRemote),
            p,
            CATALOG_DEFAULT_LIMIT
        );
    }

    async importCatalog(p: IrlibraryImportCatalogParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        if (new Set(p.ids).size !== p.ids.length) {
            throw DomainError.invalidParams('ids contains duplicates');
        }
        const remotes = this.fetchCatalogRemotesOrThrow(p.ids);

        const remoteResults: Array<{
            id: string;
            name: string;
            parsed: number;
            imported: number;
            skipped: ImportSkip[];
        }> = [];
        const storedEntries: IrLibraryEntry[] = [];
        for (const remote of remotes) {
            const {codes, skipped} = dropOversizedNames(
                parseCatalogRemote(remote)
            );
            if (p.dryRun) {
                remoteResults.push({
                    id: remote.id,
                    name: remote.name,
                    parsed: codes.length,
                    imported: 0,
                    skipped
                });
                continue;
            }
            const rows = await storeCatalogRemote({
                orgId,
                remote,
                codes,
                createdBy: sender.getUser()?.username ?? null
            });
            storedEntries.push(...rows.map(rowToEntry));
            remoteResults.push({
                id: remote.id,
                name: remote.name,
                parsed: codes.length,
                imported: rows.length,
                skipped
            });
        }
        return {
            imported: storedEntries.length,
            dryRun: p.dryRun ?? false,
            remotes: remoteResults,
            ...(p.dryRun ? {} : {entries: storedEntries})
        };
    }

    async pushToDevice(p: IrlibraryPushToDeviceParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        const hasTarget = p.irDeviceId !== undefined;
        const hasCreate = p.createDeviceName !== undefined;
        if (hasTarget === hasCreate) {
            throw DomainError.invalidParams(
                'provide exactly one of irDeviceId or createDeviceName'
            );
        }

        const entries = await this.#fetchEntriesOrThrow(orgId, p.entryIds);
        const device = this.deviceRpc.getDeviceOrThrow(p.shellyID);

        let irDeviceId = p.irDeviceId ?? null;
        let createdDevice = false;
        if (hasCreate) {
            const response = await this.deviceRpc.wrapDeviceRpc(
                'IR.AddDevice',
                () => device.sendRPC('IR.AddDevice', {name: p.createDeviceName})
            );
            irDeviceId = extractIrDeviceId(response);
            createdDevice = true;
            if (irDeviceId === null) {
                // Never write codes to a guessed component id.
                throw DomainError.operationFailed(
                    'IR.AddDevice returned no component id (preview firmware)'
                );
            }
        }

        const results = [];
        for (const entry of entries) {
            results.push(
                await IntegrationsIrLibraryService.pushEntry(
                    device,
                    irDeviceId as number,
                    entry
                )
            );
        }
        return {
            shellyID: p.shellyID,
            irDeviceId,
            createdDevice,
            // Flips to true once firmware docs pin the IRCode write shape.
            hardwarePinned: false,
            results
        };
    }

    private fetchCatalogRemotesOrThrow(ids: string[]): CatalogRemote[] {
        const remotes: CatalogRemote[] = [];
        const missing: string[] = [];
        for (const id of ids) {
            const remote = catalogOrThrow(() =>
                this.catalog.getCatalogRemote(id)
            );
            if (remote) remotes.push(remote);
            else missing.push(id);
        }
        if (missing.length > 0) {
            throw DomainError.notFound('ir catalog remote', missing.join(', '));
        }
        return remotes;
    }

    async #fetchEntriesOrThrow(
        orgId: string,
        entryIds: number[]
    ): Promise<IrLibraryEntry[]> {
        const result = await callMethod('fm.fn_ir_library_get_batch', {
            p_organization_id: orgId,
            p_ids: entryIds
        });
        const rows = (result?.rows ?? []) as EntryRow[];
        const entries = rows.map(rowToEntry);
        const found = new Set(entries.map((e) => e.id));
        const missing = entryIds.filter((id) => !found.has(id));
        if (missing.length > 0) {
            throw DomainError.notFound('irlibrary entry', missing.join(', '));
        }
        return entries;
    }

    // One IRCode.SetConfig per entry ({id, config}, the only convention seen on this firmware); hardware-pending.
    private static async pushEntry(
        device: ReturnType<DevicesDeviceRpcFacade['getDeviceOrThrow']>,
        irDeviceId: number,
        entry: IrLibraryEntry
    ): Promise<{
        entryId: number;
        ok: boolean;
        error?: string;
        response?: Record<string, unknown>;
    }> {
        try {
            const response = await device.sendRPC('IRCode.SetConfig', {
                id: irDeviceId,
                config: {name: entry.name, ...entry.payload}
            });
            return {
                entryId: entry.id,
                ok: true,
                ...(isPlainObject(response)
                    ? {response: response as Record<string, unknown>}
                    : {})
            };
        } catch (err: unknown) {
            return {
                entryId: entry.id,
                ok: false,
                error: errorMessageOf(err) ?? 'device call failed'
            };
        }
    }
}
