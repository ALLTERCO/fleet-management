import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import {finished} from 'node:stream/promises';

import {
    BACKUP_DESCRIBE,
    BACKUP_DOWNLOAD_PARAMS,
    BACKUP_LIST_PARAMS,
    BACKUP_RESTORE_PARAMS,
    BACKUP_START_DOWNLOAD_JOB_PARAMS,
    BACKUP_START_RESTORE_JOB_PARAMS,
    type BackupStartDownloadJobParams,
    type BackupStartJobResponse,
    type BackupStartRestoreJobParams
} from '@contracts/backup';
import {
    BackupDeleteParamsDto,
    BackupGetfileParamsDto,
    BackupGetParamsDto,
    BackupRenameParamsDto
} from '@contracts/backup.params.dto';
import {AuditFacade} from '@modules/audit/public/facade/audit.facade';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {organization} from '@modules/organization/public/facade/organization.facade';
import {Injectable, type OnModuleInit} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {internalCaller} from '@platform/rpc/callerFactory';
import Component from '@platform/rpc/component/Component';
import {requireOrganizationId} from '@platform/rpc/scope';
import {Registry} from '@platform/rpc/services/Registry';
import RpcError from '@platform/rpc/types/RpcError';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {isSaasMode} from '@platform/shared/saasMode';
import {captureStreamError} from '@platform/shared/services/faultGuard';
import {getLogger} from '@platform/shared/services/logging/logger';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';

import {
    hashBufferAsync,
    isArchiveSeal
} from '../../utils/organizationLifecycleBackupArchiveSeal.util';
import {
    assertBackupDownloadWithinCap,
    BACKUP_LINK_STATE,
    backupLinkAuditInput,
    extractBackupStatus,
    filterEnabledBackupContents,
    findBackupContentMismatches,
    generateId,
    getBackupCreated,
    getCreatedDateKey,
    hashBackupJobRequest,
    isExpectedFinalRestoreRpcError,
    isExpectedRebootRpcError,
    liveBackupBinding,
    normalizeBackupContents,
    readBackupRestoreJobTarget,
    storedBackupName,
    summarizeBackupContents,
    uniqueShellyIds,
    validateBackupId
} from '../../utils/organizationLifecycleBackupComponent.util';
import {JobWorker} from '../../workers/backup/jobWorker';
import {BackupArchive} from '../backup/backupArchive';
import {
    hashFileHandle,
    sealArchive,
    verifySealMac
} from '../backup/backupArchiveSeal';
import {withOrganizationActivity} from '../organizationDeletionResources';
import {ingestBackupFailureEvent} from '../ports/backupFailureAlerts.slot';

import type {
    BackupDeviceOwnership,
    BackupQueuedUnit
} from '@modules/organization/public/types/organization.types';
import type {BackupFileTransfer} from '@modules/places-dashboards/public/types/placesDashboards.backupFileTransfer.types';
import type {Caller} from '@platform/rpc/Caller';
import type {json_rpc_event, ShellyEvent} from '@platform/rpc/types';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {
    ArchiveSeal,
    BackupMetadata,
    BackupUnitResult
} from '../../types/organizationLifecycleBackup.types';
import type {
    BackupCurrentBinding,
    RestoreToDeviceParams
} from '../../types/organizationLifecycleBackupComponent.types';

const BACKUPS_DIR = path.join(__dirname, '../../../../../../data/backups');
const REGISTRY_NAME = 'backups';
// Stable reason for an import whose device the caller may not attach.
const IMPORT_DEVICE_NOT_IN_SCOPE = 'device_not_in_scope';
// Metadata key and values: where an imported backup stands against a device.
const LINK_STATE_KEY = 'link_state';

// Default chunk size for download/upload (bytes)
const DEFAULT_CHUNK_SIZE = 8192;

// Bound page size so a huge org can't materialize everything at once.
const LIST_MAX_RESULTS = 500;

// Archives hold device secrets: owner-only for files FM creates from now on.
const BACKUP_FILE_MODE = 0o600;

// Max time to wait for device to come back online after reboot (ms)
const REBOOT_TIMEOUT = 120_000;

interface BackupComponentConfig {
    enable: boolean;
    chunkSize: number;
}

type BackupMutationResult = BackupMetadata & {
    replacedBackupId?: string;
};

// A stored registry record: older records miss fields, so all are optional.
interface RegistryBackupRecord {
    id?: string;
    organizationId?: string | null;
    device?: {id?: number | null; external_id?: string};
    name?: string;
    shellyID?: string;
    deviceName?: string;
    model?: string;
    app?: string;
    fwVersion?: string;
    createdAt?: number;
    createdDateKey?: string;
    fileSize?: number | string;
    contents?: Record<string, unknown>;
    integrity?: ArchiveSeal;
    contentsSummary?: string;
    groupIds?: unknown[];
    groupNames?: unknown[];
    source?: string;
    importedBy?: BackupMetadata['importedBy'];
    metadata?: Record<string, unknown>;
}

type RegisteredDevice = NonNullable<
    ReturnType<DevicesRegistryFacade['getDevice']>
>;

interface HydratedBackup {
    raw: RegistryBackupRecord;
    metadata: BackupMetadata;
    currentBinding: BackupCurrentBinding | null;
}

type StoredBackupRecord = {
    raw: RegistryBackupRecord;
    normalized: BackupMetadata;
    currentBinding: BackupCurrentBinding | null;
};

type StagedBackupDeletion = {
    id: string;
    rollback(): Promise<void>;
    commit(): Promise<void>;
};

interface DownloadFromDeviceParams {
    shellyID: string;
    name?: string;
    contents?: Record<string, boolean>;
}

interface RestoreAuthorization {
    sender?: Caller;
    // Org that owns the restore job; the async path has no CommandSender, so the source device's org must match.
    expectedSourceOrg?: string;
}

// Base64-aligned (342×3) to fit the device's limited incoming WS buffer.
const RESTORE_BINARY_CHUNK_SIZE = 1026;

type RestoreReconnectWatcher = ReturnType<
    BackupComponent['createRestoreReconnectWatcher']
>;

type RestoreReconnectWatcherHolder = {
    current: RestoreReconnectWatcher | null;
    // Set when the final chunk's RPC was swallowed as an expected reboot; forces a post-reboot apply check.
    finalChunkUnconfirmed: boolean;
};

interface RestoreStreamArgs {
    id: string;
    shellyID: string;
    restore?: Record<string, boolean>;
    fileSize: number;
    totalChunks: number;
    fileHandle: fsPromises.FileHandle;
    watcherHolder: RestoreReconnectWatcherHolder;
}

interface RestoreChunkArgs {
    shellyID: string;
    offset: number;
    rpcParams: Record<string, unknown>;
    isLast: boolean;
    restartCount: number;
    watcherHolder: RestoreReconnectWatcherHolder;
}

function canReadDeviceBackups(sender: Caller): boolean {
    return identityAccess.isComponentPermissionAllowed(
        identityAccess.canPerformComponentOperation(sender, 'devices', 'read')
    );
}

function canUpdateDeviceBackups(sender: Caller): boolean {
    return identityAccess.isComponentPermissionAllowed(
        identityAccess.canPerformComponentOperation(sender, 'devices', 'update')
    );
}

function canDeleteDeviceBackups(sender: Caller): boolean {
    return identityAccess.isComponentPermissionAllowed(
        identityAccess.canPerformComponentOperation(sender, 'devices', 'delete')
    );
}

async function canUpdateBackupTargets(
    sender: Caller,
    rawParams: unknown
): Promise<boolean> {
    const params = validateOrThrow<BackupStartDownloadJobParams>(
        rawParams,
        BACKUP_START_DOWNLOAD_JOB_PARAMS
    );
    const shellyIDs = uniqueShellyIds(params.shellyIDs);
    if (shellyIDs.length === 0) return false;
    const decisions = await Promise.all(
        shellyIDs.map((shellyID) =>
            identityAccess.canPerformComponentOperationAsync(
                sender,
                'devices',
                'update',
                shellyID
            )
        )
    );
    return decisions.every(identityAccess.isComponentPermissionAllowed);
}

async function canUpdateBackupRestoreTarget(
    sender: Caller,
    rawParams: unknown
): Promise<boolean> {
    const params = validateOrThrow<BackupStartRestoreJobParams>(
        rawParams,
        BACKUP_START_RESTORE_JOB_PARAMS
    );
    const decision = await identityAccess.canPerformComponentOperationAsync(
        sender,
        'devices',
        'update',
        params.shellyID
    );
    return identityAccess.isComponentPermissionAllowed(decision);
}

// Capturing org owns it even if another org now reaches the device; ownerless: SaaS support only, else as before.
export function backupOwnerBlocks(
    organizationId: string | null,
    sender: Caller,
    saas: boolean = isSaasMode()
): boolean {
    if (identityAccess.canCrossOrganizationBoundary(sender)) return false;
    if (organizationId === null) return saas;
    return organizationId !== sender.getOrganizationId();
}

export function buildBackupName(
    baseName: string,
    suffixNumber?: number
): string {
    const suffix = suffixNumber && suffixNumber > 1 ? ` (${suffixNumber})` : '';
    const trimmedBase = baseName
        .trim()
        .slice(0, Math.max(1, tuning.backup.nameMaxLength - suffix.length));
    return `${trimmedBase}${suffix}`;
}

export function normalizeBackupName(name: string): string {
    const normalized = name.trim();
    if (!normalized) {
        throw RpcError.InvalidParams('Backup name cannot be empty');
    }
    if (normalized.length > tuning.backup.nameMaxLength) {
        throw RpcError.InvalidParams(
            `Backup name too long (max ${tuning.backup.nameMaxLength} characters)`
        );
    }
    return normalized;
}

/** Fire a backup_operation_failed alert event — best-effort, swallows errors. */
function reportBackupFailure(
    shellyID: string,
    err: unknown,
    devicesEvents: DevicesEventsFacade
): void {
    const organizationId = devicesEvents.getDeviceOrg(shellyID);
    if (!organizationId) return;
    const errorMessage =
        err instanceof Error ? err.message : String(err ?? 'unknown error');
    void ingestBackupFailureEvent({
        kind: 'backup_operation_failed',
        organizationId,
        shellyID,
        errorMessage
    });
}

@Injectable()
export class BackupComponent
    extends Component<BackupComponentConfig>
    implements BackupFileTransfer, OnModuleInit
{
    private readonly backupLogger = getLogger('BackupComponent');
    private activeDeviceOperations = new Map<string, 'backup' | 'restore'>();
    private activeRestoreBackupSources = new Map<string, number>();
    private stagedBackupDeletionPaths = new Map<string, Set<string>>();
    private backupMutationQueue: Promise<void> | null = null;

    constructor(
        private readonly backupArchive: BackupArchive,
        private readonly jobWorker: JobWorker,
        private readonly audit: AuditFacade,
        private readonly registry: Registry,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        super('backup', {set_config_methods: false, auto_apply_config: false});
    }

    /** Saves the config, takes the backup job units and ensures the backups directory, before app's boot steps run. */
    onModuleInit(): void {
        void this.setConfig(this.config, true);
        this.jobWorker.registerBackupUnitProcessor((unit) =>
            this.processBackupUnit(unit)
        );
        // Ensure the backups directory exists
        if (!fs.existsSync(BACKUPS_DIR)) {
            fs.mkdirSync(BACKUPS_DIR, {recursive: true, mode: 0o700});
            this.backupLogger.info(
                'Created backups directory: %s',
                BACKUPS_DIR
            );
        }
    }

    protected override checkConfigKey(key: string, value: unknown): boolean {
        switch (key) {
            case 'enable':
                return typeof value === 'boolean';
            case 'chunkSize':
                return typeof value === 'number' && value > 0;
            default:
                return super.checkConfigKey(key, value);
        }
    }

    protected override getDefaultConfig(): BackupComponentConfig {
        return {
            enable: true,
            chunkSize: DEFAULT_CHUNK_SIZE
        };
    }

    private acquireDeviceOperation(
        shellyID: string,
        operation: 'backup' | 'restore'
    ) {
        const activeOperation = this.activeDeviceOperations.get(shellyID);
        if (activeOperation) {
            throw RpcError.Domain('ResourceConflict', {
                message: `Cannot start ${operation} for device ${shellyID}: ${activeOperation} already in progress`,
                details: {
                    resourceType: 'device_backup_operation',
                    shellyID,
                    activeOperation
                }
            });
        }
        this.activeDeviceOperations.set(shellyID, operation);
    }

    private releaseDeviceOperation(
        shellyID: string,
        operation: 'backup' | 'restore'
    ) {
        if (this.activeDeviceOperations.get(shellyID) === operation) {
            this.activeDeviceOperations.delete(shellyID);
        }
    }

    private acquireRestoreBackupSource(id: string) {
        this.activeRestoreBackupSources.set(
            id,
            (this.activeRestoreBackupSources.get(id) ?? 0) + 1
        );
    }

    private releaseRestoreBackupSource(id: string) {
        const nextCount = (this.activeRestoreBackupSources.get(id) ?? 0) - 1;
        if (nextCount > 0) {
            this.activeRestoreBackupSources.set(id, nextCount);
        } else {
            this.activeRestoreBackupSources.delete(id);
        }
    }

    private trackStagedBackupDeletion(id: string, stagedPath: string) {
        const paths =
            this.stagedBackupDeletionPaths.get(id) ?? new Set<string>();
        paths.add(stagedPath);
        this.stagedBackupDeletionPaths.set(id, paths);
    }

    private untrackStagedBackupDeletion(id: string, stagedPath: string) {
        const paths = this.stagedBackupDeletionPaths.get(id);
        if (!paths) return;
        paths.delete(stagedPath);
        if (paths.size === 0) {
            this.stagedBackupDeletionPaths.delete(id);
        }
    }

    private isBackupDeletionStaged(id: string): boolean {
        return (this.stagedBackupDeletionPaths.get(id)?.size ?? 0) > 0;
    }

    private assertBackupsNotInUse(ids: string[], action: string) {
        const busy = Array.from(new Set(ids.filter(Boolean))).filter(
            (id) => (this.activeRestoreBackupSources.get(id) ?? 0) > 0
        );
        if (busy.length === 0) {
            return;
        }

        throw RpcError.Domain('ResourceConflict', {
            message: `Cannot ${action} backup${busy.length !== 1 ? 's' : ''} ${busy.join(', ')} while restore is in progress`,
            details: {resourceType: 'backup', action, busyIds: busy}
        });
    }

    private async withBackupMutationLock<T>(
        task: () => Promise<T>
    ): Promise<T> {
        const previous = this.backupMutationQueue ?? Promise.resolve();
        let releaseCurrent!: () => void;
        const current = new Promise<void>((resolve) => {
            releaseCurrent = resolve;
        });
        const tail = previous.then(
            () => current,
            () => current
        );
        this.backupMutationQueue = tail;

        await this.waitForPreviousBackupMutation(previous);

        try {
            return await task();
        } finally {
            releaseCurrent();
            if (this.backupMutationQueue === tail) {
                this.backupMutationQueue = null;
            }
        }
    }

    private async waitForPreviousBackupMutation(
        previous: Promise<void>
    ): Promise<void> {
        try {
            await previous;
        } catch (error) {
            this.logger.debug(
                'Previous backup mutation finished with error before queue continued: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    // Capture ownership is permanent; device access counts only while the device stays in the capture org.
    #assertBackupDeviceAccessible(
        sender: Caller,
        backup: BackupMetadata | undefined | null,
        currentBinding: BackupCurrentBinding | null,
        operation: 'read' | 'update' | 'delete',
        idForOracle: string
    ): void {
        if (!backup) return;
        if (
            !this.#canAccessBackupDevice({
                sender,
                backup,
                currentBinding,
                operation
            })
        ) {
            throw RpcError.NotFound('backup', idForOracle);
        }
    }

    #canAccessBackupDevice({
        sender,
        backup,
        currentBinding,
        operation
    }: {
        sender: Caller;
        backup: BackupMetadata;
        currentBinding: BackupCurrentBinding | null;
        operation: 'read' | 'update' | 'delete';
    }): boolean {
        if (backupOwnerBlocks(backup.organizationId, sender)) return false;
        const live = liveBackupBinding(backup, currentBinding);
        if (!live) return sender.grantsTenantWide('devices', operation);
        const decision = identityAccess.canPerformComponentOperation(
            sender,
            'devices',
            operation,
            live.externalId
        );
        return identityAccess.isComponentPermissionAllowed(decision);
    }

    // No CommandSender on the async path: re-check the source device is the queuing tenant's (no-op without one).
    #assertBackupSourceOrg(
        backup: BackupMetadata,
        expectedSourceOrg: string | undefined,
        idForOracle: string
    ): void {
        if (!expectedSourceOrg) return;
        if (backup.organizationId !== expectedSourceOrg) {
            throw RpcError.NotFound('backup', idForOracle);
        }
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return BACKUP_DESCRIBE;
    }

    /** List all stored backups. */
    @Component.Expose('List')
    @Component.CheckPermissions(canReadDeviceBackups)
    async list(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            shellyID?: string;
            limit?: number;
            offset?: number;
        }>(params ?? {}, BACKUP_LIST_PARAMS);
        const visibleRaw = await this.#listVisibleRawBackups(
            sender,
            p.shellyID
        );
        const offset = typeof p.offset === 'number' ? p.offset : 0;
        const limit = this.#resolveListLimit(p.limit);
        const total = visibleRaw.length;
        const pageRaw = visibleRaw.slice(offset, offset + limit);
        // Probe files (normalize) only for the visible page, never the whole multi-tenant registry.
        const items = (
            await Promise.all(
                pageRaw.map((backup) =>
                    this.normalizeAndPruneStoredBackupRecord(backup)
                )
            )
        ).filter((backup): backup is BackupMetadata => Boolean(backup));
        return buildListResponse(items, total, limit, offset);
    }

    // Org boundary first, using the cheap raw shellyID before any filesystem work.
    async #listVisibleRawBackups(
        sender: Caller,
        shellyIDFilter: string | undefined
    ): Promise<RegistryBackupRecord[]> {
        const all = await this.registry.getAll(REGISTRY_NAME);
        const hydrated = await this.#hydrateBackupOwnership(Object.values(all));
        const owned = hydrated.filter(
            (backup) =>
                !backupOwnerBlocks(backup.metadata.organizationId, sender)
        );
        const filtered = owned.filter((backup) => {
            if (!shellyIDFilter) return true;
            return (
                backup.currentBinding?.externalId === shellyIDFilter ||
                backup.metadata.device.external_id === shellyIDFilter
            );
        });
        if (identityAccess.canCrossOrganizationBoundary(sender)) {
            return filtered.map((backup) => backup.metadata);
        }

        const live = (backup: HydratedBackup) =>
            liveBackupBinding(backup.metadata, backup.currentBinding);
        const accessible = await sender.filterAccessibleDevices(
            filtered.flatMap((backup) => live(backup)?.externalId ?? [])
        );
        const tenantWide = sender.grantsTenantWide('devices', 'read');
        return filtered
            .filter((backup) => {
                const binding = live(backup);
                return binding
                    ? accessible.has(binding.externalId)
                    : tenantWide;
            })
            .map((backup) => backup.metadata);
    }

    #resolveListLimit(requested: unknown): number {
        const cap = LIST_MAX_RESULTS;
        if (typeof requested === 'number' && requested > 0) {
            return Math.min(requested, cap);
        }
        return cap;
    }

    /** Get a single backup by ID. */
    @Component.Expose('Get', {params: BackupGetParamsDto})
    @Component.CheckPermissions(canReadDeviceBackups)
    async get(
        v: BackupGetParamsDto,
        sender: Caller
    ): Promise<BackupMetadata | null> {
        validateBackupId(v.id);
        const backup = await this.getStoredBackupRecord(v.id);
        this.#assertBackupDeviceAccessible(
            sender,
            backup?.normalized,
            backup?.currentBinding ?? null,
            'read',
            v.id
        );
        return backup?.normalized ?? null;
    }

    /** Create a backup on the device, wait for reboot/readiness, then download and store it locally. */
    @Component.Expose('DownloadFromDevice')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async downloadFromDevice(
        rawParams: unknown,
        sender: Caller
    ): Promise<BackupMutationResult> {
        const params = validateOrThrow<DownloadFromDeviceParams>(
            rawParams,
            BACKUP_DOWNLOAD_PARAMS
        );
        const {shellyID, contents} = params;
        const customName =
            typeof params.name === 'string'
                ? normalizeBackupName(params.name)
                : undefined;

        this.acquireDeviceOperation(shellyID, 'backup');
        try {
            return await this.doDownloadFromDevice(
                shellyID,
                customName,
                contents,
                sender
            );
        } catch (err) {
            reportBackupFailure(shellyID, err, this.devicesEvents);
            if (err instanceof RpcError) throw err;
            if (err instanceof Error) throw err;
            // Pass cause as-is so device's {code, message} survives
            throw RpcError.DeviceFailed('Backup download', err, shellyID);
        } finally {
            this.releaseDeviceOperation(shellyID, 'backup');
        }
    }

    @Component.Expose('StartDownloadJob')
    @Component.CheckPermissions(
        async (sender, params) => await canUpdateBackupTargets(sender, params)
    )
    async startDownloadJob(
        rawParams: unknown,
        sender: Caller
    ): Promise<BackupStartJobResponse> {
        const params = validateOrThrow<BackupStartDownloadJobParams>(
            rawParams,
            BACKUP_START_DOWNLOAD_JOB_PARAMS
        );
        const shellyIDs = uniqueShellyIds(params.shellyIDs);
        const tenantId = requireOrganizationId(sender);
        const authority = organization.snapshotJobAuthority(
            sender,
            tenantId,
            'update'
        );
        const createdBy = sender.getUser()?.username ?? authority.userId;
        const target = {
            deviceIds: shellyIDs,
            ...(params.name ? {name: normalizeBackupName(params.name)} : {}),
            ...(params.contents
                ? {contents: normalizeBackupContents(params.contents)}
                : {})
        };
        const job = await organization.createBackupJob({
            tenantId,
            target,
            mode: 'create',
            createdBy,
            idempotencyKey: params.idempotencyKey,
            requestHash: hashBackupJobRequest('create', target),
            authority
        });
        if (job.created) {
            await organization.enqueueBackupTargets({
                tenantId,
                jobId: job.jobId,
                deviceIds: shellyIDs
            });
        }
        return {jobId: job.jobId};
    }

    @Component.Expose('StartRestoreJob')
    @Component.CheckPermissions(
        async (sender, params) =>
            await canUpdateBackupRestoreTarget(sender, params)
    )
    async startRestoreJob(
        rawParams: unknown,
        sender: Caller
    ): Promise<BackupStartJobResponse> {
        const params = validateOrThrow<BackupStartRestoreJobParams>(
            rawParams,
            BACKUP_START_RESTORE_JOB_PARAMS
        );
        const backupId = String(params.id);
        validateBackupId(backupId);
        const storedBackup = await this.getStoredBackupRecord(backupId);
        this.#assertBackupDeviceAccessible(
            sender,
            storedBackup?.normalized,
            storedBackup?.currentBinding ?? null,
            'update',
            backupId
        );
        if (!storedBackup) {
            throw RpcError.NotFound('backup', backupId);
        }
        this.#assertLinkConfirmed(
            storedBackup.normalized,
            params.confirmLinkedDevice === true
        );

        const tenantId = requireOrganizationId(sender);
        const authority = organization.snapshotJobAuthority(
            sender,
            tenantId,
            'update'
        );
        const createdBy = sender.getUser()?.username ?? authority.userId;
        const restoreSelection = filterEnabledBackupContents(params.restore);
        const target = {
            backupId,
            deviceIds: [params.shellyID],
            ...(restoreSelection ? {restore: restoreSelection} : {}),
            ...(params.confirmLinkedDevice ? {confirmLinkedDevice: true} : {})
        };
        const job = await organization.createBackupJob({
            tenantId,
            target,
            mode: 'restore',
            createdBy,
            idempotencyKey: params.idempotencyKey,
            requestHash: hashBackupJobRequest('restore', target),
            authority
        });
        if (job.created) {
            await organization.enqueueBackupTargets({
                tenantId,
                jobId: job.jobId,
                deviceIds: [params.shellyID]
            });
        }
        return {jobId: job.jobId};
    }

    private async processBackupUnit(
        unit: BackupQueuedUnit
    ): Promise<BackupUnitResult> {
        if (unit.mode === 'restore') {
            return await this.processBackupRestoreUnit(unit);
        }
        if (unit.mode !== 'create') {
            throw new Error(`Unsupported backup job mode: ${unit.mode}`);
        }
        return await this.processBackupCreateUnit(unit);
    }

    private async processBackupCreateUnit(
        unit: BackupQueuedUnit
    ): Promise<BackupUnitResult> {
        const target = unit.target_summary;
        const name = typeof target.name === 'string' ? target.name : undefined;
        const contents =
            target.contents &&
            typeof target.contents === 'object' &&
            !Array.isArray(target.contents)
                ? (target.contents as Record<string, boolean>)
                : undefined;

        // Only a named capture can replace a stored backup, so only it needs the queuing user's current rights.
        const sender = name ? await this.#senderForJobUnit(unit) : undefined;
        this.acquireDeviceOperation(unit.device_id, 'backup');
        try {
            const result = await this.doDownloadFromDevice(
                unit.device_id,
                name,
                contents,
                sender
            );
            return {backupId: result.id, result};
        } catch (err) {
            reportBackupFailure(unit.device_id, err, this.devicesEvents);
            throw err;
        } finally {
            this.releaseDeviceOperation(unit.device_id, 'backup');
        }
    }

    // Use the queuing user's rights as of now: a user who lost access since enqueue cannot restore or replace.
    async #senderForJobUnit(unit: BackupQueuedUnit): Promise<Caller> {
        const sender =
            unit.authority.kind === 'user'
                ? await organization.restoreCurrentUserAuthority(unit.authority)
                : null;
        if (!sender) throw RpcError.Domain('PermissionDenied');
        return sender;
    }

    private async processBackupRestoreUnit(
        unit: BackupQueuedUnit
    ): Promise<BackupUnitResult> {
        const params = readBackupRestoreJobTarget(unit);
        // tenant_id in the job table is the org authorized at enqueue; re-bind it so runs cannot cross tenants.
        const result = await this.restoreBackupToDevice(params, {
            sender: await this.#senderForJobUnit(unit),
            expectedSourceOrg: unit.tenant_id
        });
        return {
            result: {
                ...result,
                backupId: params.id,
                shellyID: params.shellyID
            }
        };
    }

    private async doDownloadFromDevice(
        shellyID: string,
        customName: string | undefined,
        contents: Record<string, boolean> | undefined,
        sender: Caller | undefined
    ): Promise<BackupMutationResult> {
        const captureOrganizationId = this.devicesEvents.getDeviceOrg(shellyID);
        if (!captureOrganizationId) throw RpcError.Unauthorized();
        return withOrganizationActivity(
            {organizationId: captureOrganizationId, kind: 'file'},
            async (assertWritable) => {
                await assertWritable();
                // Phases in order: preflight, create on device, download chunks, persist; each owns retry/cleanup.
                const preflight = await this.#preflightCreateBackup(
                    shellyID,
                    contents
                );
                const created = await this.#triggerDeviceBackup(
                    preflight.initialDevice,
                    shellyID,
                    preflight.requestedContents,
                    preflight.previousBackupCreated
                );
                const downloaded = await this.#downloadBackupChunks(
                    shellyID,
                    preflight.chunkSize
                );
                try {
                    await assertWritable();
                    return await this.#persistDownloadedBackup({
                        captureOrganizationId,
                        shellyID,
                        customName,
                        sender,
                        initialDevice: preflight.initialDevice,
                        info: preflight.initialDevice.info,
                        requestedContents: preflight.requestedContents,
                        actualContents: created.actualContents,
                        mismatchedContents: created.mismatchedContents,
                        groupSnapshot: preflight.groupSnapshot,
                        backupId: downloaded.backupId,
                        filePath: downloaded.filePath,
                        fileSize: downloaded.fileSize,
                        sha256: downloaded.sha256
                    });
                } catch (error) {
                    await this.deleteFileIfExists(downloaded.filePath);
                    throw error;
                }
            }
        );
    }

    async #preflightCreateBackup(
        shellyID: string,
        contents: Record<string, boolean> | undefined
    ) {
        const initialDevice = this.devicesRegistry.getDevice(shellyID);
        if (!initialDevice) {
            throw RpcError.Domain('DeviceOffline', {
                message: `Device ${shellyID} not found or offline`,
                shellyID
            });
        }
        const chunkSize = this.config.chunkSize || DEFAULT_CHUNK_SIZE;
        const requestedContents = normalizeBackupContents(contents);
        const groupSnapshot = await this.getGroupSnapshot(shellyID);
        let previousBackupCreated = getBackupCreated(initialDevice.status);
        // Best-effort refresh; a failed read falls back to the cached value (the timestamp is a high-water mark).
        try {
            const currentStatus = await initialDevice.sendRPC(
                'Sys.GetStatus',
                {}
            );
            previousBackupCreated =
                getBackupCreated(currentStatus) ?? previousBackupCreated;
        } catch (error: unknown) {
            this.backupLogger.debug(
                'Failed to read existing backup status for %s before create: %s',
                shellyID,
                errorMessageOf(error) ?? String(error)
            );
        }
        return {
            initialDevice,
            chunkSize,
            requestedContents,
            previousBackupCreated,
            groupSnapshot
        };
    }

    async #triggerDeviceBackup(
        device: RegisteredDevice,
        shellyID: string,
        requestedContents: Record<string, boolean>,
        previousBackupCreated: number | undefined
    ) {
        // Sys.CreateBackup reboots the device and can drop the RPC first; the readiness check is the truth.
        this.backupLogger.info(
            'Creating backup on device %s (contents: %s)',
            shellyID,
            summarizeBackupContents(requestedContents)
        );
        this.emitStatus(
            {backupProgress: {shellyID, phase: 'creating'}},
            shellyID
        );
        try {
            await device.sendRPC('Sys.CreateBackup', requestedContents);
        } catch (error: unknown) {
            if (!isExpectedRebootRpcError(error)) throw error;
            this.backupLogger.info(
                'CreateBackup RPC for %s ended during reboot: %s',
                shellyID,
                errorMessageOf(error) ?? String(error)
            );
        }
        this.emitStatus(
            {backupProgress: {shellyID, phase: 'rebooting'}},
            shellyID
        );
        const backupStatus = await this.waitForBackupReady(
            shellyID,
            previousBackupCreated
        );
        const actualContents = normalizeBackupContents(
            backupStatus?.contents as Record<string, unknown> | undefined
        );
        const mismatchedContents = findBackupContentMismatches(
            requestedContents,
            actualContents
        );
        return {backupStatus, actualContents, mismatchedContents};
    }

    // The device can claim any size and the job timeout only races this loop: cap bytes, time, iterations.
    #captureLimit(shellyID: string): {
        maxBytes: number;
        reason: 'too_large' | 'device_fs_size';
    } {
        const configured = tuning.backup.captureMaxBytes;
        const fsSize =
            this.devicesRegistry.getDevice(shellyID)?.status?.sys?.fs_size;
        if (typeof fsSize === 'number' && fsSize > 0 && fsSize < configured) {
            return {maxBytes: fsSize, reason: 'device_fs_size'};
        }
        return {maxBytes: configured, reason: 'too_large'};
    }

    #refuseCapture(
        shellyID: string,
        reason:
            | 'too_large'
            | 'device_fs_size'
            | 'deadline'
            | 'iterations'
            | 'no_progress'
            | 'chunk_oversize',
        detail: Record<string, unknown>
    ): never {
        this.observabilityRecorder.incrementLabeledCounter(
            'backup_capture_refused_total',
            {
                reason
            }
        );
        this.backupLogger.warn(
            'Backup capture from %s refused: %s %j',
            shellyID,
            reason,
            detail
        );
        if (reason === 'no_progress' || reason === 'chunk_oversize') {
            throw RpcError.DeviceFailed(
                'Sys.DownloadBackup',
                `Device sent an unusable chunk (${reason})`,
                shellyID
            );
        }
        throw RpcError.Domain('OperationFailed', {
            message: 'Device backup was refused',
            details: {
                reason:
                    reason === 'deadline' || reason === 'iterations'
                        ? 'backup_capture_stalled'
                        : 'backup_too_large',
                limit: reason,
                ...detail
            }
        });
    }

    async #downloadBackupChunks(shellyID: string, chunkSize: number) {
        this.emitStatus(
            {backupProgress: {shellyID, phase: 'downloading'}},
            shellyID
        );
        this.backupLogger.info(
            'Downloading backup from device %s (chunk size: %d)',
            shellyID,
            chunkSize
        );
        const backupId = generateId();
        const filePath = path.join(BACKUPS_DIR, `${backupId}.zip`);
        const limit = this.#captureLimit(shellyID);
        const deadlineAt = Date.now() + tuning.backup.captureDeadlineMs;
        const maxIterations = Math.ceil(limit.maxBytes / chunkSize) + 16;
        const hash = createHash('sha256');
        const writeStream = fs.createWriteStream(filePath, {
            mode: BACKUP_FILE_MODE
        });
        // Catch async fd errors (disk full) so they surface at the next await, not crash during a sendRPC gap.
        const throwIfWriteFailed = captureStreamError(
            writeStream,
            `backup-write:${shellyID}`
        );
        let fileSize = 0;
        let offset = 0;
        let left = 1;
        let iterations = 0;
        try {
            while (left > 0) {
                throwIfWriteFailed();
                if (iterations++ >= maxIterations) {
                    this.#refuseCapture(shellyID, 'iterations', {
                        maxIterations
                    });
                }
                if (Date.now() > deadlineAt) {
                    this.#refuseCapture(shellyID, 'deadline', {
                        deadlineMs: tuning.backup.captureDeadlineMs
                    });
                }
                const device = this.devicesRegistry.getDevice(shellyID);
                if (!device) {
                    throw RpcError.Domain('DeviceOffline', {
                        message: `Device ${shellyID} went offline during backup download`,
                        operation: 'backup_download',
                        shellyID
                    });
                }
                const response = await device.sendRPC('Sys.DownloadBackup', {
                    offset,
                    len: chunkSize
                });
                if (!response?.data) {
                    throw RpcError.DeviceFailed(
                        'Sys.DownloadBackup',
                        `Invalid response at offset ${offset}`,
                        shellyID
                    );
                }
                const chunkBuffer = Buffer.from(response.data, 'base64');
                left = response.left ?? 0;
                if (chunkBuffer.length > chunkSize) {
                    this.#refuseCapture(shellyID, 'chunk_oversize', {
                        chunkBytes: chunkBuffer.length,
                        chunkSize
                    });
                }
                if (chunkBuffer.length === 0 && left > 0) {
                    this.#refuseCapture(shellyID, 'no_progress', {offset});
                }
                if (fileSize + chunkBuffer.length > limit.maxBytes) {
                    this.#refuseCapture(shellyID, limit.reason, {
                        maxBytes: limit.maxBytes
                    });
                }
                fileSize += chunkBuffer.length;
                hash.update(chunkBuffer);
                await this.writeBackupChunk(writeStream, chunkBuffer);
                offset += chunkBuffer.length;
                this.backupLogger.debug(
                    'Downloaded chunk: offset=%d, size=%d, left=%d',
                    offset - chunkBuffer.length,
                    chunkBuffer.length,
                    left
                );
            }
            writeStream.end();
            await finished(writeStream);
        } catch (error) {
            writeStream.destroy();
            // The file opens asynchronously: delete only after it closed, or an early refusal leaves an empty file.
            if (!writeStream.closed) {
                await new Promise<void>((resolve) =>
                    writeStream.once('close', resolve)
                );
            }
            await this.deleteFileIfExists(filePath);
            throw error;
        }
        return {backupId, filePath, fileSize, sha256: hash.digest('hex')};
    }

    async #persistDownloadedBackup(p: {
        captureOrganizationId: string;
        shellyID: string;
        customName: string | undefined;
        sender: Caller | undefined;
        initialDevice: RegisteredDevice;
        info: RegisteredDevice['info'];
        requestedContents: Record<string, boolean>;
        actualContents: Record<string, boolean>;
        mismatchedContents: string[];
        groupSnapshot: {groupIds: number[]; groupNames: string[]};
        backupId: string;
        filePath: string;
        fileSize: number;
        sha256: string;
    }): Promise<BackupMutationResult> {
        const {
            shellyID,
            customName,
            sender,
            initialDevice,
            info,
            requestedContents,
            actualContents,
            mismatchedContents,
            groupSnapshot,
            backupId,
            fileSize,
            sha256
        } = p;
        const latestDevice = this.devicesRegistry.getDevice(shellyID);
        const deviceName =
            latestDevice?.config?.sys?.device?.name ||
            initialDevice.config?.sys?.device?.name ||
            shellyID;
        const createdAt = Date.now();
        const dateStr = getCreatedDateKey(createdAt);
        const contentsSummary = summarizeBackupContents(actualContents);
        const defaultNameBase =
            deviceName === shellyID
                ? `${shellyID}-${dateStr}`
                : `${deviceName}-${shellyID}-${dateStr}`;
        return await this.withBackupMutationLock(async () => {
            // Owner is the device's org at capture time; later transfers keep it.
            const captureOrganizationId = p.captureOrganizationId;
            const finalName = normalizeBackupName(
                customName
                    ? customName
                    : await this.getUniqueGeneratedBackupName(
                          defaultNameBase,
                          captureOrganizationId
                      )
            );
            const metadata: BackupMetadata = {
                id: backupId,
                organizationId: captureOrganizationId,
                device: {
                    id: initialDevice.id,
                    external_id: shellyID
                },
                name: finalName,
                shellyID,
                deviceName,
                model: info.model,
                app: info.app,
                fwVersion: info.ver,
                createdAt,
                createdDateKey: dateStr,
                fileSize,
                contents: actualContents,
                contentsSummary,
                groupIds: groupSnapshot.groupIds,
                groupNames: groupSnapshot.groupNames,
                integrity: sealArchive(
                    {id: backupId, source: 'device'},
                    sha256,
                    fileSize
                ),
                metadata: {
                    device_name: deviceName,
                    group_ids: groupSnapshot.groupIds,
                    group_names: groupSnapshot.groupNames,
                    requested_contents:
                        summarizeBackupContents(requestedContents),
                    actual_contents: contentsSummary,
                    content_selection_honored:
                        mismatchedContents.length === 0 ? 'yes' : 'no',
                    ...(mismatchedContents.length > 0
                        ? {
                              selection_warning:
                                  'Device returned different backup contents than requested',
                              mismatched_keys: mismatchedContents.join(', ')
                          }
                        : {})
                }
            };
            const replacements =
                customName && sender
                    ? await this.#replaceableByName(
                          sender,
                          customName,
                          metadata.organizationId
                      )
                    : [];
            this.assertBackupsNotInUse(
                replacements.map((replacement) => replacement.normalized.id),
                'replace'
            );
            const stagedReplacements = await this.stageBackupFileDeletions(
                replacements.map((replacement) => replacement.normalized.id)
            );

            try {
                await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
                    draft[backupId] = metadata;
                    for (const replacement of replacements) {
                        delete draft[replacement.normalized.id];
                    }
                });
            } catch (error) {
                await this.rollbackStagedBackupDeletions(stagedReplacements);
                throw error;
            }

            await this.commitStagedBackupDeletions(
                stagedReplacements,
                'replace existing backup files during create'
            );
            if (sender) {
                this.#auditReplaced(sender, replacements, backupId);
            }

            this.backupLogger.info(
                'Backup stored: id=%s, name=%s, size=%d bytes',
                backupId,
                metadata.name,
                fileSize
            );
            await this.#enforceRetention(metadata, sender);

            return {
                ...this.normalizeStoredBackup(metadata),
                ...(replacements[0]
                    ? {replacedBackupId: replacements[0].normalized.id}
                    : {})
            };
        });
    }

    // Prune oldest captured backups over the count/byte caps (0 = off); never new, imported or restoring ones.
    async #enforceRetention(
        created: BackupMetadata,
        sender: Caller | undefined
    ): Promise<void> {
        const keep = tuning.backup.keepLastPerDevice;
        const byteCap = tuning.backup.tenantMaxBytes;
        if ((keep <= 0 && byteCap <= 0) || !created.organizationId) return;
        try {
            const all = Object.values(
                await this.registry.getAll(REGISTRY_NAME)
            ) as BackupMetadata[];
            const mine = all.filter(
                (b) => b.organizationId === created.organizationId
            );
            const deletable = (b: BackupMetadata) =>
                b.id !== created.id &&
                b.source !== 'imported' &&
                (this.activeRestoreBackupSources.get(b.id) ?? 0) === 0;
            const victims = new Map<string, 'keep_last' | 'tenant_bytes'>();
            const deviceOf = (b: BackupMetadata) =>
                b.device?.external_id ?? b.shellyID;
            if (keep > 0) {
                const sameDevice = mine
                    .filter(
                        (b) =>
                            b.source !== 'imported' &&
                            b.id !== created.id &&
                            deviceOf(b) === deviceOf(created)
                    )
                    .sort((a, b) => b.createdAt - a.createdAt);
                // The new backup takes one of the N slots.
                for (const old of sameDevice.slice(keep - 1)) {
                    if (deletable(old)) victims.set(old.id, 'keep_last');
                }
            }
            if (byteCap > 0) {
                let total = mine
                    .filter((b) => !victims.has(b.id))
                    .reduce((sum, b) => sum + (Number(b.fileSize) || 0), 0);
                const oldestFirst = mine
                    .filter((b) => deletable(b) && !victims.has(b.id))
                    .sort((a, b) => a.createdAt - b.createdAt);
                for (const old of oldestFirst) {
                    if (total <= byteCap) break;
                    victims.set(old.id, 'tenant_bytes');
                    total -= Number(old.fileSize) || 0;
                }
                if (total > byteCap) {
                    this.backupLogger.warn(
                        'Tenant %s backup bytes %d stay over the cap %d: nothing more may be removed',
                        created.organizationId,
                        total,
                        byteCap
                    );
                }
            }
            if (victims.size === 0) return;
            const ids = [...victims.keys()];
            const staged = await this.stageBackupFileDeletions(ids);
            try {
                await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
                    for (const id of ids) delete draft[id];
                });
            } catch (error) {
                await this.rollbackStagedBackupDeletions(staged);
                throw error;
            }
            await this.commitStagedBackupDeletions(
                staged,
                'remove backups past the retention limit'
            );
            for (const [id, reason] of victims) {
                this.audit.logRpc({
                    username: sender?.getUser()?.username,
                    actorUserId: sender?.getUserId(),
                    method: 'Backup.Retention',
                    params: {
                        id,
                        shellyID: created.shellyID,
                        reason,
                        keptBackupId: created.id
                    },
                    organizationId: created.organizationId,
                    ipAddress: sender?.getSourceIp(),
                    agentKeyId: sender?.getCredentialId()
                });
            }
            this.backupLogger.info(
                'Retention removed %d backup(s) for org %s',
                ids.length,
                created.organizationId
            );
        } catch (error) {
            // The capture itself succeeded; do not turn a cleanup failure into one.
            this.backupLogger.error(
                'Backup retention failed for %s: %s',
                created.id,
                errorMessageOf(error) ?? String(error)
            );
        }
    }

    // The org's device with that Shelly ID (or the one it replaced) from the database; null when none.
    async #deviceOfOrg(
        organizationId: string | null,
        externalId: string
    ): Promise<{id: number | null; externalId: string} | null> {
        if (organizationId === null) return null;
        const resolved = await organization.resolveBackupDeviceOwners([
            {
                backupId: 'import',
                organizationId,
                device: {id: null, external_id: externalId}
            }
        ]);
        const owner = resolved.get('import');
        if (
            !owner?.currentExternalId ||
            owner.currentOrganizationId !== organizationId
        ) {
            return null;
        }
        return {id: owner.device.id, externalId: owner.currentExternalId};
    }

    // Skipped, not refused: refusing would reveal a same-name backup the caller cannot see.
    async #replaceableByName(
        sender: Caller,
        name: string,
        organizationId: string | null,
        exceptId?: string
    ) {
        return (
            await this.findStoredBackupsByName(name, organizationId)
        ).filter(
            (entry) =>
                entry.normalized.id !== exceptId &&
                this.#canAccessBackupDevice({
                    sender,
                    backup: entry.normalized,
                    currentBinding: entry.currentBinding,
                    operation: 'delete'
                })
        );
    }

    #auditBackup(
        sender: Caller,
        method: string,
        params: Record<string, unknown>
    ): void {
        this.audit.logRpc({
            username: sender.getUser()?.username,
            actorUserId: sender.getUserId(),
            method,
            params,
            organizationId: sender.getOrganizationId(),
            ipAddress: sender.getSourceIp(),
            agentKeyId: sender.getCredentialId()
        });
    }

    #auditReplaced(
        sender: Caller,
        replaced: {normalized: BackupMetadata}[],
        replacedBy: string
    ): void {
        for (const {normalized} of replaced) {
            this.#auditBackup(sender, 'Backup.Delete', {
                id: normalized.id,
                shellyID: normalized.device.external_id,
                replacedBy
            });
        }
    }

    /** Identity/model come from the validated archive only; owner is the importing org; fail before any write. */
    async importBackup(input: {
        fileBuffer: Buffer;
        organizationId: string | null;
        sender: Caller;
        requestedName?: string;
        originalFileName?: string;
    }): Promise<BackupMetadata> {
        const parsed = await this.backupArchive.parseAndValidateBackupArchive(
            input.fileBuffer,
            tuning.backup.importMaxBytes
        );
        const archiveSha256 = await hashBufferAsync(input.fileBuffer);

        const backupId = generateId();
        const filePath = this.getBackupFilePath(backupId);
        const createdAt = Date.now();
        const dateStr = getCreatedDateKey(createdAt);
        const contentsSummary = summarizeBackupContents(parsed.contents);
        const deviceName = parsed.deviceName || parsed.sourceDeviceId;
        const defaultNameBase =
            deviceName === parsed.sourceDeviceId
                ? `${parsed.sourceDeviceId}-${dateStr}`
                : `${deviceName}-${parsed.sourceDeviceId}-${dateStr}`;
        // The database decides: this process's device-org map can lag or be empty on another process.
        const orgDevice = await this.#deviceOfOrg(
            input.organizationId,
            parsed.sourceDeviceId
        );
        const inOrg = orgDevice !== null;
        // One refusal for any out-of-scope case (no hint); the async check loads org devices, an HTTP sender has none.
        const allowed = inOrg
            ? identityAccess.isComponentPermissionAllowed(
                  await identityAccess.canPerformComponentOperationAsync(
                      input.sender,
                      'devices',
                      'update',
                      orgDevice.externalId
                  )
              )
            : input.sender.grantsTenantWide('devices', 'update');
        if (!allowed) {
            throw RpcError.Domain('ValidationFailed', {
                message: 'Backup device is not in scope for this account',
                field: 'file',
                details: {reason: IMPORT_DEVICE_NOT_IN_SCOPE}
            });
        }
        const sourceDeviceId = orgDevice?.id ?? null;

        if (!input.organizationId) throw RpcError.Unauthorized();
        return withOrganizationActivity(
            {organizationId: input.organizationId, kind: 'file'},
            async (assertWritable) =>
                this.withBackupMutationLock(async () => {
                    await assertWritable();
                    const requestedName =
                        typeof input.requestedName === 'string' &&
                        input.requestedName.trim()
                            ? input.requestedName
                            : undefined;
                    const finalName = normalizeBackupName(
                        requestedName ??
                            (await this.getUniqueGeneratedBackupName(
                                defaultNameBase,
                                input.organizationId
                            ))
                    );

                    const metadata: BackupMetadata = {
                        id: backupId,
                        organizationId: input.organizationId,
                        device: {
                            id: sourceDeviceId,
                            external_id: parsed.sourceDeviceId
                        },
                        name: finalName,
                        shellyID: parsed.sourceDeviceId,
                        deviceName,
                        model: parsed.model,
                        app: parsed.app,
                        fwVersion: parsed.fwVersion,
                        createdAt,
                        createdDateKey: dateStr,
                        fileSize: input.fileBuffer.length,
                        contents: parsed.contents,
                        contentsSummary,
                        groupIds: [],
                        groupNames: [],
                        source: 'imported',
                        integrity: sealArchive(
                            {id: backupId, source: 'imported'},
                            archiveSha256,
                            input.fileBuffer.length
                        ),
                        importedBy: {
                            userId: input.sender.getUserId(),
                            username: input.sender.getUser()?.username
                        },
                        importedAt: createdAt,
                        metadata: {
                            device_name: deviceName,
                            source: 'imported',
                            actual_contents: contentsSummary,
                            ...(input.originalFileName
                                ? {original_file_name: input.originalFileName}
                                : {})
                        }
                    };

                    // Bytes first, then registry; roll back the file if the record write fails.
                    await assertWritable();
                    await fsPromises.writeFile(filePath, input.fileBuffer, {
                        mode: BACKUP_FILE_MODE
                    });
                    try {
                        await assertWritable();
                        await this.registry.mutateRegistry(
                            REGISTRY_NAME,
                            (draft) => {
                                draft[backupId] = metadata;
                            }
                        );
                    } catch (error) {
                        await this.deleteFileIfExists(filePath);
                        throw error;
                    }

                    this.#auditBackup(input.sender, 'Backup.Import', {
                        id: backupId,
                        shellyID: parsed.sourceDeviceId,
                        size: input.fileBuffer.length,
                        sha256: archiveSha256,
                        linked: sourceDeviceId !== null
                    });
                    this.backupLogger.info(
                        'Backup imported: id=%s, name=%s, model=%s, size=%d bytes',
                        backupId,
                        finalName,
                        parsed.model,
                        input.fileBuffer.length
                    );
                    return this.normalizeStoredBackup(metadata);
                })
        );
    }

    @Component.Expose('Rename', {params: BackupRenameParamsDto})
    @Component.CheckPermissions(canUpdateDeviceBackups)
    async rename(
        params: BackupRenameParamsDto,
        sender: Caller
    ): Promise<BackupMutationResult | null> {
        const {id} = params;
        validateBackupId(id);
        const name = normalizeBackupName(params.name);

        return await this.withBackupMutationLock(async () => {
            const storedBackup = await this.getStoredBackupRecord(id);
            const backup = storedBackup?.raw;
            if (!backup) {
                throw RpcError.NotFound('backup', id);
            }
            this.#assertBackupDeviceAccessible(
                sender,
                storedBackup?.normalized,
                storedBackup?.currentBinding ?? null,
                'update',
                id
            );

            const replacements = await this.#replaceableByName(
                sender,
                name,
                storedBackup.normalized.organizationId,
                id
            );
            this.assertBackupsNotInUse(
                [
                    id,
                    ...replacements.map(
                        (replacement) => replacement.normalized.id
                    )
                ],
                'rename'
            );
            const stagedReplacements = await this.stageBackupFileDeletions(
                replacements.map((replacement) => replacement.normalized.id)
            );

            const updated = {...backup, name};
            try {
                await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
                    draft[id] = updated;
                    for (const replacement of replacements) {
                        delete draft[replacement.normalized.id];
                    }
                });
            } catch (error) {
                await this.rollbackStagedBackupDeletions(stagedReplacements);
                throw error;
            }
            await this.commitStagedBackupDeletions(
                stagedReplacements,
                'replace existing backup files during rename'
            );
            this.#auditReplaced(sender, replacements, id);

            this.backupLogger.info(
                'Backup renamed: id=%s, new name=%s',
                id,
                name
            );
            return {
                ...this.normalizeStoredBackup(updated),
                ...(replacements[0]
                    ? {replacedBackupId: replacements[0].normalized.id}
                    : {})
            };
        });
    }

    async purgeOrganizationCapturedBackups(input: {
        organizationId: string;
        signal: AbortSignal;
        assertFence(): Promise<void>;
        capturedDeviceIds: readonly number[];
        capturedExternalIds: readonly string[];
    }): Promise<{deleted: number; verifiedAbsent: true}> {
        await input.assertFence();
        input.signal.throwIfAborted();
        return this.withBackupMutationLock(async () => {
            const ids: string[] = [];
            const devices = new Set(input.capturedDeviceIds);
            const externalIds = new Set(input.capturedExternalIds);
            await this.registry.mutateRegistry(REGISTRY_NAME, async (draft) => {
                await input.assertFence();
                input.signal.throwIfAborted();
                for (const raw of Object.values(draft)) {
                    if (
                        (typeof raw?.organizationId !== 'string' ||
                            !raw.organizationId) &&
                        (devices.has(raw?.device?.id) ||
                            externalIds.has(
                                raw?.device?.external_id ?? raw?.shellyID
                            ))
                    )
                        throw new Error(
                            'organization_backup_ownership_ambiguous'
                        );
                }
                for (const [id, raw] of Object.entries(draft)) {
                    if (raw?.organizationId !== input.organizationId) continue;
                    validateBackupId(id);
                    if (id === '.' || id === '..' || raw.id !== id)
                        throw new Error('organization_backup_invalid_record');
                    this.assertBackupsNotInUse([id], 'close organization');
                    ids.push(id);
                }
                for (const id of ids) {
                    await input.assertFence();
                    input.signal.throwIfAborted();
                    const filename = this.getBackupFilePath(id);
                    const candidates = [filename];
                    for await (const entry of await fsPromises.opendir(
                        BACKUPS_DIR
                    )) {
                        if (
                            entry.name.startsWith(`${id}.zip.deleting-`) &&
                            /^\d+-[a-f0-9]+$/.test(
                                entry.name.slice(`${id}.zip.deleting-`.length)
                            )
                        )
                            candidates.push(path.join(BACKUPS_DIR, entry.name));
                    }
                    for (const candidate of candidates) {
                        try {
                            if (
                                (await fsPromises.realpath(candidate)) !==
                                candidate
                            )
                                throw new Error(
                                    'organization_backup_invalid_path'
                                );
                            await fsPromises.unlink(candidate);
                        } catch (error) {
                            if (
                                (error as NodeJS.ErrnoException).code !==
                                'ENOENT'
                            )
                                throw error;
                        }
                    }
                    delete draft[id];
                }
            });
            await input.assertFence();
            input.signal.throwIfAborted();
            const remaining = await this.registry.getAll(REGISTRY_NAME);
            if (
                Object.values(remaining).some(
                    (raw) => raw?.organizationId === input.organizationId
                )
            )
                throw new Error('organization_backup_cleanup_incomplete');
            for (const id of ids) {
                try {
                    await fsPromises.lstat(this.getBackupFilePath(id));
                    throw new Error('organization_backup_cleanup_incomplete');
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                        throw error;
                }
            }
            return {deleted: ids.length, verifiedAbsent: true};
        });
    }

    /** Delete a backup (file + metadata). */
    @Component.Expose('Delete', {params: BackupDeleteParamsDto})
    @Component.CheckPermissions(canDeleteDeviceBackups)
    async delete(
        params: BackupDeleteParamsDto,
        sender: Caller
    ): Promise<{success: boolean}> {
        const {id} = params;
        validateBackupId(id);

        return await this.withBackupMutationLock(async () => {
            const storedBackup = await this.getStoredBackupRecord(id);
            const backup = storedBackup?.raw;
            if (!backup) {
                throw RpcError.NotFound('backup', id);
            }
            this.#assertBackupDeviceAccessible(
                sender,
                storedBackup?.normalized,
                storedBackup?.currentBinding ?? null,
                'delete',
                id
            );

            this.assertBackupsNotInUse([id], 'delete');
            await this.removeStoredBackup(id);

            this.backupLogger.info(
                'Backup deleted: id=%s, name=%s',
                id,
                backup.name
            );
            return {success: true};
        });
    }

    /** Stage the file, drop the registry entry (restore the file if that fails), then commit the file deletion. */
    private async removeStoredBackup(id: string): Promise<void> {
        const stagedDeletion = await this.stageBackupFileDeletion(id);

        try {
            await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
                delete draft[id];
            });
        } catch (error) {
            await stagedDeletion.rollback();
            throw error;
        }

        await this.commitStagedBackupDeletions(
            [stagedDeletion],
            'delete backup file'
        );
    }

    /** Same-model target; fresh device ref per chunk survives reconnects; per-chunk timeout guards hangs. */
    @Component.Expose('RestoreToDevice')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async restoreToDevice(
        rawParams: unknown,
        sender: Caller
    ): Promise<{success: boolean}> {
        const params = validateOrThrow<RestoreToDeviceParams>(
            rawParams,
            BACKUP_RESTORE_PARAMS
        );
        return await this.restoreBackupToDevice(params, {sender});
    }

    private async restoreBackupToDevice(
        params: RestoreToDeviceParams,
        // Optional only for unit tests that drive the restore without a user; production callers pass the sender.
        authorization: RestoreAuthorization = {}
    ): Promise<{success: boolean}> {
        const {id, shellyID, restore} = params;
        validateBackupId(id);
        this.acquireDeviceOperation(shellyID, 'restore');
        const watcherHolder: RestoreReconnectWatcherHolder = {
            current: null,
            finalChunkUnconfirmed: false
        };
        let sourceLockHeld = false;
        let fileHandle: fsPromises.FileHandle | null = null;
        try {
            const stored = await this.#preflightRestore(
                id,
                shellyID,
                authorization,
                params.confirmLinkedDevice === true
            );
            sourceLockHeld = true;
            // One handle for the hash check and the upload: a file swapped after the check cannot be the one sent.
            fileHandle = await fsPromises.open(this.getBackupFilePath(id), 'r');
            const fileStat = await fileHandle.stat();
            await this.#verifyArchiveBeforeRestore(
                fileHandle,
                stored.raw,
                id,
                shellyID,
                authorization.sender
            );
            const totalChunks = Math.ceil(
                fileStat.size / RESTORE_BINARY_CHUNK_SIZE
            );

            this.backupLogger.info(
                'Restoring backup %s to device %s (total size: %d bytes, ~%d chunks)',
                id,
                shellyID,
                fileStat.size,
                totalChunks
            );

            await this.#streamRestoreChunksToDevice({
                id,
                shellyID,
                restore,
                fileSize: fileStat.size,
                totalChunks,
                fileHandle,
                watcherHolder
            });

            const watcher = watcherHolder.current;
            if (watcher) {
                await watcher.waitForReconnect();
                watcher.cleanup();
                watcherHolder.current = null;
            }

            if (watcherHolder.finalChunkUnconfirmed) {
                await this.#confirmRestoreApplied(shellyID, id);
            }

            this.backupLogger.info(
                'Backup %s restore completed on device %s after reconnect confirmation.',
                id,
                shellyID
            );

            return {success: true};
        } catch (err) {
            reportBackupFailure(shellyID, err, this.devicesEvents);
            throw err;
        } finally {
            await fileHandle?.close();
            watcherHolder.current?.cleanup();
            if (sourceLockHeld) this.releaseRestoreBackupSource(id);
            this.releaseDeviceOperation(shellyID, 'restore');
        }
    }

    // Only changed bytes hard-stop; a MAC problem or unsealed record restores and is named in the audit row.
    async #verifyArchiveBeforeRestore(
        fileHandle: fsPromises.FileHandle,
        raw: RegistryBackupRecord,
        id: string,
        shellyID: string,
        sender: Caller | undefined
    ): Promise<void> {
        const source = raw.source === 'imported' ? 'imported' : 'device';
        const auditVerify = (integrity: string) => {
            if (!sender) return;
            this.#auditBackup(sender, 'Backup.RestoreVerify', {
                id,
                shellyID,
                source,
                integrity
            });
        };
        if (raw.integrity === undefined) {
            auditVerify('unsealed');
            return;
        }
        const seal = raw.integrity;
        const fail = (integrity: string): never => {
            auditVerify(integrity);
            throw RpcError.Domain('ResourceConflict', {
                message: `Backup ${id} changed on disk and was not restored`,
                details: {
                    resourceType: 'backup_restore',
                    reason: 'backup_integrity_failed'
                }
            });
        };
        if (!isArchiveSeal(seal)) {
            // Nothing to compare against: same as a MAC problem, restore and name it.
            auditVerify('seal_unverified');
            return;
        }
        const stat = await fileHandle.stat();
        if (stat.size !== seal.size) return fail('bad_hash');
        const hashed = await hashFileHandle(fileHandle);
        if (hashed.bytes !== seal.size || hashed.sha256 !== seal.sha256) {
            return fail('bad_hash');
        }
        const verdict = verifySealMac({id, source}, seal);
        auditVerify(verdict === 'ok' ? 'ok' : 'seal_unverified');
    }

    // Apply was never acked; reconnect proves only boot, so probe rather than report success.
    async #confirmRestoreApplied(shellyID: string, id: string): Promise<void> {
        const device = this.devicesRegistry.getDevice(shellyID);
        if (!device) {
            throw RpcError.Domain('DeviceOffline', {
                message: `Device ${shellyID} did not return after restoring backup ${id}`,
                operation: 'backup_restore',
                shellyID
            });
        }
        try {
            await device.sendRPC('Shelly.GetDeviceInfo', {});
        } catch (error) {
            throw RpcError.DeviceFailed(
                `Confirm restore of backup ${id}`,
                error,
                shellyID
            );
        }
    }

    // Restart from 0 on chunk failure: device drops chunks on disconnect.
    async #streamRestoreChunksToDevice(args: RestoreStreamArgs): Promise<void> {
        const {id, shellyID, restore, fileSize, totalChunks, fileHandle} = args;
        let offset = 0;
        let currentChunk = 0;
        let restartCount = 0;
        while (offset < fileSize) {
            const bytesToRead = Math.min(
                RESTORE_BINARY_CHUNK_SIZE,
                fileSize - offset
            );
            const chunkBuffer = Buffer.allocUnsafe(bytesToRead);
            const {bytesRead} = await fileHandle.read(
                chunkBuffer,
                0,
                bytesToRead,
                offset
            );
            if (bytesRead <= 0) {
                throw RpcError.OperationFailed(
                    `read restore chunk from backup ${id} at offset ${offset}`
                );
            }
            const isLast = offset + bytesRead >= fileSize;
            const rpcParams: Record<string, unknown> = {
                offset,
                data: chunkBuffer.subarray(0, bytesRead).toString('base64')
            };
            if (isLast) {
                rpcParams.final = true;
                const restoreSelection = filterEnabledBackupContents(restore);
                if (restoreSelection) rpcParams.restore = restoreSelection;
            }

            const {sent, restarted} = await this.#sendRestoreChunkWithRetry({
                shellyID,
                offset,
                rpcParams,
                isLast,
                restartCount,
                watcherHolder: args.watcherHolder
            });

            if (restarted) {
                restartCount++;
                offset = 0;
                currentChunk = 0;
                continue;
            }
            if (!sent) {
                throw RpcError.DeviceFailed(
                    'Sys.UploadBackup',
                    `Failed after ${tuning.backup.restoreChunkMaxRetries} attempts`,
                    shellyID
                );
            }

            offset += bytesRead;
            currentChunk++;
            this.#emitRestoreProgress(shellyID, id, currentChunk, totalChunks);
            this.backupLogger.debug(
                'Uploaded chunk %d/%d: offset=%d, decodedBytes=%d, final=%s',
                currentChunk,
                totalChunks,
                offset - bytesRead,
                bytesRead,
                isLast
            );
        }
    }

    // Returns {sent, restarted}: at most one is true.
    async #sendRestoreChunkWithRetry(
        args: RestoreChunkArgs
    ): Promise<{sent: boolean; restarted: boolean}> {
        const {shellyID, offset, rpcParams, isLast, restartCount} = args;
        const maxRetries = tuning.backup.restoreChunkMaxRetries;
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const device = this.devicesRegistry.getDevice(shellyID);
            if (!device) {
                if (attempt < maxRetries) {
                    this.backupLogger.warn(
                        'Device %s offline during restore (attempt %d/%d), waiting...',
                        shellyID,
                        attempt,
                        maxRetries
                    );
                    await this.sleep(tuning.backup.restoreRetryDelayMs);
                    continue;
                }
                throw RpcError.Domain('DeviceOffline', {
                    message: `Device ${shellyID} went offline during restore`,
                    operation: 'backup_restore',
                    shellyID
                });
            }

            try {
                await this.#raceRestoreChunkSend(
                    device,
                    rpcParams,
                    isLast,
                    args
                );
                return {sent: true, restarted: false};
            } catch (e: unknown) {
                this.backupLogger.warn(
                    'Restore chunk failed for %s at offset %d (attempt %d/%d): %s',
                    shellyID,
                    offset,
                    attempt,
                    maxRetries,
                    (e as Error).message || e
                );
                if (restartCount < tuning.backup.restoreMaxRestarts) {
                    this.backupLogger.info(
                        'Restarting restore upload from offset 0 for %s (restart %d/%d)',
                        shellyID,
                        restartCount + 1,
                        tuning.backup.restoreMaxRestarts
                    );
                    await this.sleep(tuning.backup.restoreRetryDelayMs);
                    return {sent: false, restarted: true};
                }
            }
        }
        return {sent: false, restarted: false};
    }

    // Final chunk: reconnect confirms, not the send result.
    async #raceRestoreChunkSend(
        device: NonNullable<ReturnType<DevicesRegistryFacade['getDevice']>>,
        rpcParams: Record<string, unknown>,
        isLast: boolean,
        args: RestoreChunkArgs
    ): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(
                () => reject(new Error('Chunk send timeout')),
                tuning.backup.restoreChunkTimeoutMs
            );
        });
        const send = () =>
            Promise.race([
                device.sendRPC('Sys.RestoreBackup', rpcParams),
                timeoutPromise
            ]);

        if (!isLast) {
            try {
                await send();
            } finally {
                clearTimeout(timer);
            }
            return;
        }

        const holder = args.watcherHolder;
        if (!holder.current) {
            holder.current = this.createRestoreReconnectWatcher(args.shellyID);
        }
        // Device reboots and may not respond; confirm reconnect instead.
        try {
            await send();
        } catch (e: unknown) {
            if (!isExpectedFinalRestoreRpcError(e)) {
                holder.current.cleanup();
                holder.current = null;
                throw e;
            }
            // Apply never acked and reconnect does not prove it landed: demand a post-reboot probe.
            holder.finalChunkUnconfirmed = true;
            this.backupLogger.info(
                'Final restore chunk for %s ended during reboot/apply: %s',
                args.shellyID,
                errorMessageOf(e) ?? String(e)
            );
        } finally {
            clearTimeout(timer);
        }
    }

    #emitRestoreProgress(
        shellyID: string,
        backupId: string,
        chunk: number,
        totalChunks: number
    ): void {
        this.emitStatus(
            {
                restoreProgress: {
                    shellyID,
                    backupId,
                    chunk,
                    totalChunks,
                    percent: Math.round((chunk / totalChunks) * 100)
                }
            },
            shellyID
        );
    }

    // A device the import found by itself is restored only after a person with update rights confirms.
    #assertLinkConfirmed(backup: BackupMetadata, confirmed: boolean): boolean {
        if (
            backup.metadata?.[LINK_STATE_KEY] !== BACKUP_LINK_STATE.unconfirmed
        ) {
            return false;
        }
        if (!confirmed) {
            throw RpcError.Domain('ResourceConflict', {
                message: 'Confirm the device link before restoring this backup',
                details: {
                    resourceType: 'backup_restore',
                    reason: 'backup_link_unconfirmed'
                }
            });
        }
        return true;
    }

    // Kept only after every preflight check passed, so a refused restore does not leave the link confirmed.
    async #recordLinkConfirmation(
        backup: BackupMetadata,
        sender: Caller | undefined
    ): Promise<void> {
        await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
            const entry = draft[backup.id];
            if (!entry) return;
            entry.metadata = {
                ...entry.metadata,
                [LINK_STATE_KEY]: BACKUP_LINK_STATE.confirmed
            };
        });
        if (sender) {
            this.#auditBackup(sender, 'Backup.ConfirmLink', {
                id: backup.id,
                shellyID: backup.device.external_id
            });
        }
    }

    // Holds the source lock only when all restore preflight checks pass.
    async #preflightRestore(
        id: string,
        shellyID: string,
        authorization: RestoreAuthorization,
        linkConfirmed: boolean
    ): Promise<StoredBackupRecord> {
        let sourceLockHeld = false;
        try {
            const storedBackup = await this.withBackupMutationLock(async () => {
                this.acquireRestoreBackupSource(id);
                sourceLockHeld = true;
                const current = await this.getStoredBackupRecord(id);
                if (!current) throw RpcError.NotFound('backup', id);
                return current;
            });
            if (!storedBackup) {
                throw RpcError.NotFound('backup', id);
            }
            // The archive carries device secrets: the source needs the download right; the target may differ.
            if (authorization.sender) {
                this.#assertBackupDeviceAccessible(
                    authorization.sender,
                    storedBackup.normalized,
                    storedBackup.currentBinding,
                    'update',
                    id
                );
            }
            this.#assertBackupSourceOrg(
                storedBackup.normalized,
                authorization.expectedSourceOrg,
                id
            );
            const confirmsLink = this.#assertLinkConfirmed(
                storedBackup.normalized,
                linkConfirmed
            );
            const backup = storedBackup.raw;
            const initialDevice = this.devicesRegistry.getDevice(shellyID);
            if (!initialDevice) {
                throw RpcError.Domain('DeviceOffline', {
                    message: `Device ${shellyID} not found or offline`,
                    shellyID
                });
            }
            const deviceInfo = initialDevice.info;
            if (deviceInfo.model !== backup.model) {
                throw RpcError.Domain('ResourceConflict', {
                    message: `Model mismatch: backup is for ${backup.model}, target device is ${deviceInfo.model}`,
                    details: {
                        resourceType: 'backup_restore',
                        reason: 'model_mismatch',
                        backupModel: backup.model,
                        deviceModel: deviceInfo.model
                    }
                });
            }
            if (backup.app && deviceInfo.app && deviceInfo.app !== backup.app) {
                throw RpcError.Domain('ResourceConflict', {
                    message: `App mismatch: backup is for ${backup.app}, target device is ${deviceInfo.app}`,
                    details: {
                        resourceType: 'backup_restore',
                        reason: 'app_mismatch',
                        backupApp: backup.app,
                        deviceApp: deviceInfo.app
                    }
                });
            }
            if (confirmsLink) {
                await this.#recordLinkConfirmation(
                    storedBackup.normalized,
                    authorization.sender
                );
            }
            return storedBackup;
        } catch (err) {
            if (sourceLockHeld) this.releaseRestoreBackupSource(id);
            throw err;
        }
    }

    /** Get the base64-encoded backup file for client download. */
    @Component.Expose('GetFile', {params: BackupGetfileParamsDto})
    @Component.CheckPermissions(canUpdateDeviceBackups)
    async getFile(
        params: BackupGetfileParamsDto,
        sender: Caller
    ): Promise<{data: string; name: string; size: number}> {
        const {id} = params;
        validateBackupId(id);

        const storedBackup = await this.getStoredBackupRecord(id);
        const backup = storedBackup?.raw;
        if (!backup) {
            throw RpcError.NotFound('backup', id);
        }
        this.#assertBackupDeviceAccessible(
            sender,
            storedBackup?.normalized,
            storedBackup?.currentBinding ?? null,
            'update',
            id
        );

        const filePath = this.getBackupFilePath(id);
        // GetFile buffers the file as base64 (~2.33x RAM); the cap bounds it, streaming needs a route change.
        const stat = await fsPromises.stat(filePath);
        assertBackupDownloadWithinCap(stat.size);

        const fileData = await fsPromises.readFile(filePath);

        return {
            data: fileData.toString('base64'),
            name: `${backup.name}.zip`,
            size: fileData.length
        };
    }

    // One audit row at download start and one at end, never per chunk, so no write per 64 KB.
    async auditDownloadChunk(
        sender: Caller,
        id: string,
        chunk: {offset: number; eof: boolean}
    ): Promise<void> {
        if (chunk.offset !== 0 && !chunk.eof) return;
        const stored = await this.registry.getFromRegistry(REGISTRY_NAME, id);
        const phase = chunk.eof
            ? chunk.offset === 0
                ? 'complete'
                : 'end'
            : 'start';
        this.#auditBackup(sender, 'FileTransfer.ReadChunk', {
            kind: 'backup',
            artifactId: id,
            shellyID: stored?.device?.external_id ?? stored?.shellyID,
            phase
        });
    }

    async resolveFileForTransfer(
        id: string,
        sender: Caller
    ): Promise<{filePath: string; fileName: string; sizeBytes: number}> {
        validateBackupId(id);
        const storedBackup = await this.getStoredBackupRecord(id);
        if (!storedBackup) throw RpcError.NotFound('backup', id);
        this.#assertBackupDeviceAccessible(
            sender,
            storedBackup.normalized,
            storedBackup.currentBinding,
            'update',
            id
        );
        const filePath = this.getBackupFilePath(id);
        const stat = await fsPromises.stat(filePath);
        assertBackupDownloadWithinCap(stat.size);
        return {
            filePath,
            fileName: `${storedBackup.normalized.name}.zip`,
            sizeBytes: stat.size
        };
    }

    /** Wait for a device to come back online after reboot and have a backup ready in its status. */
    private async waitForBackupReady(
        shellyID: string,
        previousCreated?: number
    ): Promise<Record<string, unknown>> {
        return await new Promise<Record<string, unknown>>((resolve, reject) => {
            let settled = false;
            let statusListenerId: number | null = null;
            let connectListenerId: number | null = null;

            const cleanup = () => {
                settled = true;
                clearTimeout(timeoutId);
                if (statusListenerId !== null) {
                    this.devicesEvents.removeEventListener(
                        statusListenerId,
                        'Shelly.Status'
                    );
                }
                if (connectListenerId !== null) {
                    this.devicesEvents.removeEventListener(
                        connectListenerId,
                        'Shelly.Connect'
                    );
                }
            };

            const resolveIfReady = (data: unknown, source: string): boolean => {
                if (settled) return true;

                const backupStatus = extractBackupStatus(data);
                if (!backupStatus) return false;

                if (backupStatus.error) {
                    cleanup();
                    reject(
                        new Error(
                            `Backup creation failed on device: ${backupStatus.error}`
                        )
                    );
                    return true;
                }

                const created =
                    typeof backupStatus.created === 'number'
                        ? backupStatus.created
                        : undefined;
                if (!created) {
                    return false;
                }

                if (
                    typeof previousCreated === 'number' &&
                    created <= previousCreated
                ) {
                    this.backupLogger.debug(
                        'Ignoring stale backup on %s from %s (created=%d, previous=%d)',
                        shellyID,
                        source,
                        created,
                        previousCreated
                    );
                    return false;
                }

                this.backupLogger.info(
                    'Backup ready on device %s via %s (created: %d)',
                    shellyID,
                    source,
                    created
                );
                cleanup();
                resolve(backupStatus);
                return true;
            };

            const checkCurrentDeviceStatus = async (source: string) => {
                if (settled) return;

                const device = this.devicesRegistry.getDevice(shellyID);
                if (!device) return;

                if (resolveIfReady(device.status, `${source}:cached`)) {
                    return;
                }

                try {
                    const statusResponse = await device.sendRPC(
                        'Sys.GetStatus',
                        {}
                    );
                    resolveIfReady(statusResponse, `${source}:rpc`);
                } catch (error: unknown) {
                    this.backupLogger.debug(
                        'Waiting for device %s backup via %s: %s',
                        shellyID,
                        source,
                        errorMessageOf(error) ?? String(error)
                    );
                }
            };

            const timeoutId = setTimeout(() => {
                void (async () => {
                    if (settled) return;

                    await checkCurrentDeviceStatus('timeout fallback');
                    if (settled) return;

                    cleanup();
                    reject(
                        new Error(
                            `Timeout waiting for backup to be ready on device ${shellyID}`
                        )
                    );
                })();
            }, REBOOT_TIMEOUT);

            statusListenerId = this.devicesEvents.addEventListener(
                internalCaller(),
                'Shelly.Status',
                {shellyIDs: [shellyID]},
                (event: json_rpc_event) => {
                    void resolveIfReady(
                        (event as ShellyEvent.Status).params?.status,
                        'status event'
                    );
                }
            );

            connectListenerId = this.devicesEvents.addEventListener(
                internalCaller(),
                'Shelly.Connect',
                {shellyIDs: [shellyID]},
                (event: json_rpc_event) => {
                    if (
                        resolveIfReady(
                            (event as ShellyEvent.Connect).params?.device
                                ?.status,
                            'connect event'
                        )
                    ) {
                        return;
                    }
                    void checkCurrentDeviceStatus('connect event');
                }
            );

            void checkCurrentDeviceStatus('initial check');
        });
    }

    private createRestoreReconnectWatcher(shellyID: string) {
        const initialDevice = this.devicesRegistry.getDevice(shellyID);
        let disconnectListenerId: number | null = null;
        let connectListenerId: number | null = null;
        let cleanedUp = false;
        let sawDisconnect = false;
        let sawConnect = false;
        let resolveConnect: (() => void) | null = null;

        const connectPromise = new Promise<void>((resolve) => {
            resolveConnect = resolve;
        });

        const cleanup = () => {
            if (cleanedUp) return;
            cleanedUp = true;
            if (disconnectListenerId !== null) {
                this.devicesEvents.removeEventListener(
                    disconnectListenerId,
                    'Shelly.Disconnect'
                );
            }
            if (connectListenerId !== null) {
                this.devicesEvents.removeEventListener(
                    connectListenerId,
                    'Shelly.Connect'
                );
            }
        };

        disconnectListenerId = this.devicesEvents.addEventListener(
            internalCaller(),
            'Shelly.Disconnect',
            {shellyIDs: [shellyID]},
            () => {
                sawDisconnect = true;
                this.backupLogger.info(
                    'Observed device %s disconnect during restore apply',
                    shellyID
                );
            }
        );

        connectListenerId = this.devicesEvents.addEventListener(
            internalCaller(),
            'Shelly.Connect',
            {shellyIDs: [shellyID]},
            () => {
                sawConnect = true;
                this.backupLogger.info(
                    'Observed device %s reconnect after restore apply',
                    shellyID
                );
                resolveConnect?.();
                resolveConnect = null;
            }
        );

        // waitForReconnect is a method; its `this` is the returned object.
        const backupLogger = this.backupLogger;
        const devicesRegistry = this.devicesRegistry;
        return {
            cleanup,
            async waitForReconnect() {
                if (sawConnect) return;

                let timeoutId: ReturnType<typeof setTimeout> | undefined;
                try {
                    await Promise.race([
                        connectPromise,
                        new Promise<void>((resolve, reject) => {
                            timeoutId = setTimeout(async () => {
                                const device =
                                    devicesRegistry.getDevice(shellyID);
                                const deviceWasReplaced =
                                    Boolean(device) && device !== initialDevice;
                                if (device && deviceWasReplaced) {
                                    try {
                                        await device.sendRPC(
                                            'Shelly.GetDeviceInfo',
                                            {}
                                        );
                                        backupLogger.info(
                                            sawDisconnect
                                                ? 'Restore reconnect for %s confirmed via post-reboot RPC after disconnect'
                                                : 'Restore reconnect for %s confirmed via replacement device object + post-reboot RPC without observed disconnect/connect events',
                                            shellyID
                                        );
                                        resolve();
                                        return;
                                    } catch (error: unknown) {
                                        backupLogger.debug(
                                            'Restore reconnect RPC fallback for %s failed: %s',
                                            shellyID,
                                            errorMessageOf(error) ??
                                                String(error)
                                        );
                                    }
                                }

                                reject(
                                    new Error(
                                        `Timeout waiting for device ${shellyID} to reconnect after restore`
                                    )
                                );
                            }, REBOOT_TIMEOUT);
                        })
                    ]);
                } finally {
                    if (timeoutId) {
                        clearTimeout(timeoutId);
                    }
                }
            }
        };
    }

    // Backup names are unique per organization, never across organizations.
    private async findStoredBackupsByName(
        name: string,
        organizationId: string | null
    ): Promise<StoredBackupRecord[]> {
        // Unowned backups of every tenant share null, so null never matches.
        if (organizationId === null) return [];
        const all = await this.registry.getAll(REGISTRY_NAME);
        const matchingEntries = Object.values(all).filter(
            (raw) => storedBackupName(raw) === name
        );

        if (matchingEntries.length === 0) {
            return [];
        }

        const kept = (
            await Promise.all(
                matchingEntries.map(async (raw) =>
                    (await this.normalizeAndPruneStoredBackupRecord(raw))
                        ? raw
                        : null
                )
            )
        ).filter(Boolean);
        const hydrated = await this.#hydrateBackupOwnership(kept);

        return hydrated
            .map(({raw, metadata, currentBinding}) => ({
                raw,
                normalized: metadata,
                currentBinding
            }))
            .filter(
                (entry) => entry.normalized.organizationId === organizationId
            );
    }

    private async getUniqueGeneratedBackupName(
        baseName: string,
        organizationId: string | null
    ): Promise<string> {
        const all = await this.registry.getAll(REGISTRY_NAME);
        const existingNames = new Set(
            Object.values(all)
                .filter(
                    (raw) => (raw?.organizationId ?? null) === organizationId
                )
                .map((raw) =>
                    typeof raw?.name === 'string' ? raw.name.trim() : ''
                )
                .filter(Boolean)
        );

        let attempt = 1;
        while (true) {
            const candidate = buildBackupName(baseName, attempt);
            if (!existingNames.has(candidate)) {
                return candidate;
            }
            attempt++;
        }
    }

    private getBackupFilePath(id: string): string {
        return path.join(BACKUPS_DIR, `${id}.zip`);
    }

    private async normalizeAndPruneStoredBackupRecord(
        raw: RegistryBackupRecord
    ): Promise<BackupMetadata | null> {
        const normalized = this.normalizeStoredBackup(raw);
        if (!normalized.id) {
            return null;
        }

        const filePath = this.getBackupFilePath(normalized.id);
        if (await this.backupFileExists(filePath)) {
            return normalized;
        }

        if (this.isBackupDeletionStaged(normalized.id)) {
            this.backupLogger.debug(
                'Skipping prune for backup %s because file deletion is currently staged',
                normalized.id
            );
            return normalized;
        }

        this.backupLogger.warn(
            'Pruning backup registry entry %s (%s) because the file is missing: %s',
            normalized.id,
            normalized.name,
            filePath
        );
        await this.registry.removeFromRegistry(REGISTRY_NAME, normalized.id, {
            id: normalized.id
        });
        return null;
    }

    private async getStoredBackupRecord(id: string): Promise<{
        raw: RegistryBackupRecord;
        normalized: BackupMetadata;
        currentBinding: BackupCurrentBinding | null;
    } | null> {
        const raw = await this.registry.getFromRegistry(REGISTRY_NAME, id);
        if (!raw) {
            return null;
        }

        const normalized = await this.normalizeAndPruneStoredBackupRecord(raw);
        if (!normalized) {
            return null;
        }
        const [hydrated] = await this.#hydrateBackupOwnership([raw]);

        return {
            raw: {
                ...raw,
                organizationId: hydrated.metadata.organizationId,
                device: hydrated.metadata.device,
                shellyID: hydrated.metadata.device.external_id
            },
            normalized: hydrated.metadata,
            currentBinding: hydrated.currentBinding
        };
    }

    async #hydrateBackupOwnership(
        raws: RegistryBackupRecord[]
    ): Promise<HydratedBackup[]> {
        const backups = raws.map((raw) => this.normalizeStoredBackup(raw));
        const captureIds = backups
            .filter(
                (backup) =>
                    backup.organizationId === null || backup.device.id === null
            )
            .map((backup) => backup.id);
        const captures = await organization.backupCaptureOwners(captureIds);

        for (const backup of backups) {
            const capture = captures.get(backup.id);
            if (!capture) continue;
            if (backup.organizationId === null) {
                backup.organizationId = capture.organizationId;
            }
            if (backup.device.id === null) {
                backup.device.id = capture.device.id;
            }
            if (!backup.device.external_id) {
                backup.device.external_id = capture.device.external_id;
                backup.shellyID = capture.device.external_id;
            }
        }

        const probes = backups
            .filter(
                (backup) =>
                    backup.organizationId !== null &&
                    backup.device.external_id.length > 0
            )
            .map((backup) => ({
                backupId: backup.id,
                organizationId: backup.organizationId as string,
                device: backup.device
            }));
        const resolved = await organization.resolveBackupDeviceOwners(probes);
        const newlyLinked = new Set<string>();
        for (const backup of backups) {
            const owner: BackupDeviceOwnership | undefined = resolved.get(
                backup.id
            );
            if (!owner) continue;
            if (backup.device.id === null) {
                backup.device.id = owner.device.id;
                // A detached import found its device: a person confirms the link before the archive is restored.
                if (backup.device.id !== null && backup.source === 'imported') {
                    newlyLinked.add(backup.id);
                    backup.metadata = {
                        ...backup.metadata,
                        [LINK_STATE_KEY]: BACKUP_LINK_STATE.unconfirmed
                    };
                }
            }
        }

        const changed = backups.filter((backup, index) => {
            const raw = raws[index];
            return (
                raw?.organizationId !== backup.organizationId ||
                raw?.device?.id !== backup.device.id ||
                raw?.device?.external_id !== backup.device.external_id
            );
        });
        if (changed.length > 0) {
            const linkedAudit: BackupMetadata[] = [];
            await this.registry.mutateRegistry(REGISTRY_NAME, (draft) => {
                for (const backup of changed) {
                    if (!draft[backup.id]) continue;
                    // Only the writer that still sees an unlinked record links it, so concurrent reads audit once.
                    const wasUnlinked =
                        (draft[backup.id].device?.id ?? null) === null;
                    draft[backup.id].organizationId = backup.organizationId;
                    draft[backup.id].device = backup.device;
                    draft[backup.id].shellyID = backup.device.external_id;
                    if (newlyLinked.has(backup.id) && wasUnlinked) {
                        draft[backup.id].metadata = backup.metadata;
                        linkedAudit.push(backup);
                    }
                }
            });
            for (const backup of linkedAudit) {
                const raw = raws.find((entry) => entry?.id === backup.id);
                this.audit.logRpc(
                    backupLinkAuditInput(backup, raw?.importedBy)
                );
            }
        }
        return backups.map((metadata, index) => {
            const owner =
                resolved.get(metadata.id) ?? captures.get(metadata.id);
            return {
                raw: raws[index],
                metadata,
                currentBinding:
                    owner?.currentExternalId && owner.currentOrganizationId
                        ? {
                              externalId: owner.currentExternalId,
                              organizationId: owner.currentOrganizationId
                          }
                        : null
            };
        });
    }

    private normalizeStoredBackup(
        raw: RegistryBackupRecord | undefined
    ): BackupMetadata {
        const createdAt =
            typeof raw?.createdAt === 'number' ? raw.createdAt : Date.now();
        const rawDeviceId = raw?.device?.id;
        const linkedDeviceId =
            typeof rawDeviceId === 'number' &&
            Number.isInteger(rawDeviceId) &&
            rawDeviceId > 0
                ? rawDeviceId
                : undefined;
        const contents = normalizeBackupContents(raw?.contents);
        const metadata =
            raw?.metadata && typeof raw.metadata === 'object'
                ? raw.metadata
                : {};

        const groupIds = Array.isArray(raw?.groupIds)
            ? raw.groupIds
                  .map((value: unknown) => Number(value))
                  .filter((value: number) => Number.isFinite(value))
            : Array.isArray(metadata.group_ids)
              ? metadata.group_ids
                    .map((value: unknown) => Number(value))
                    .filter((value: number) => Number.isFinite(value))
              : [];

        const groupNames = Array.isArray(raw?.groupNames)
            ? raw.groupNames
                  .map((value: unknown) => String(value))
                  .filter(Boolean)
            : Array.isArray(metadata.group_names)
              ? metadata.group_names
                    .map((value: unknown) => String(value))
                    .filter(Boolean)
              : [];

        return {
            id: String(raw?.id ?? ''),
            organizationId:
                typeof raw?.organizationId === 'string' && raw.organizationId
                    ? raw.organizationId
                    : null,
            device: {
                id: linkedDeviceId ?? null,
                external_id: String(
                    raw?.device?.external_id ?? raw?.shellyID ?? ''
                )
            },
            name: String(raw?.name ?? ''),
            shellyID: String(raw?.shellyID ?? raw?.device?.external_id ?? ''),
            deviceName:
                typeof raw?.deviceName === 'string' && raw.deviceName
                    ? raw.deviceName
                    : typeof metadata.device_name === 'string' &&
                        metadata.device_name
                      ? metadata.device_name
                      : String(raw?.shellyID ?? ''),
            model: String(raw?.model ?? ''),
            app: String(raw?.app ?? ''),
            fwVersion: String(raw?.fwVersion ?? ''),
            createdAt,
            createdDateKey:
                typeof raw?.createdDateKey === 'string' && raw.createdDateKey
                    ? raw.createdDateKey
                    : getCreatedDateKey(createdAt),
            fileSize:
                typeof raw?.fileSize === 'number'
                    ? raw.fileSize
                    : Number(raw?.fileSize ?? 0),
            contents,
            contentsSummary:
                typeof raw?.contentsSummary === 'string' && raw.contentsSummary
                    ? raw.contentsSummary
                    : typeof metadata.actual_contents === 'string' &&
                        metadata.actual_contents
                      ? metadata.actual_contents
                      : summarizeBackupContents(contents),
            groupIds,
            groupNames,
            source: raw?.source === 'imported' ? 'imported' : 'device',
            metadata:
                raw?.source === 'imported' && linkedDeviceId === undefined
                    ? {
                          ...metadata,
                          [LINK_STATE_KEY]: BACKUP_LINK_STATE.notLinkedYet
                      }
                    : metadata
        };
    }

    // Group snapshot waits for an org-scoped backup API; the envelope keeps its shape so it can fill later.
    private async getGroupSnapshot(_shellyID: string): Promise<{
        groupIds: number[];
        groupNames: string[];
    }> {
        return {groupIds: [], groupNames: []};
    }

    private async stageBackupFileDeletions(
        ids: string[]
    ): Promise<StagedBackupDeletion[]> {
        const staged: StagedBackupDeletion[] = [];

        try {
            for (const id of ids) {
                staged.push(await this.stageBackupFileDeletion(id));
            }
            return staged;
        } catch (error) {
            await this.rollbackStagedBackupDeletions(staged);
            throw error;
        }
    }

    private async stageBackupFileDeletion(
        id: string
    ): Promise<StagedBackupDeletion> {
        const filePath = this.getBackupFilePath(id);
        const stagedPath = `${filePath}.deleting-${Date.now()}-${randomBytes(6).toString('hex')}`;

        try {
            await fsPromises.rename(filePath, stagedPath);
            this.trackStagedBackupDeletion(id, stagedPath);
        } catch (error: unknown) {
            if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
                return {
                    id,
                    commit: async () => {},
                    rollback: async () => {}
                };
            }
            throw RpcError.OperationFailed(
                `stage backup file ${filePath} for deletion`,
                error
            );
        }

        return {
            id,
            commit: async () => {
                try {
                    await fsPromises.unlink(stagedPath);
                    this.untrackStagedBackupDeletion(id, stagedPath);
                } catch (error: unknown) {
                    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                        throw RpcError.OperationFailed(
                            `remove staged backup file ${stagedPath}`,
                            error
                        );
                    }
                    this.untrackStagedBackupDeletion(id, stagedPath);
                }
            },
            rollback: async () => {
                try {
                    await fsPromises.rename(stagedPath, filePath);
                    this.untrackStagedBackupDeletion(id, stagedPath);
                } catch (error: unknown) {
                    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                        throw RpcError.OperationFailed(
                            `restore staged backup file ${filePath}`,
                            error
                        );
                    }
                    this.untrackStagedBackupDeletion(id, stagedPath);
                }
            }
        };
    }

    private async rollbackStagedBackupDeletions(
        stagedDeletions: StagedBackupDeletion[]
    ): Promise<void> {
        for (const stagedDeletion of [...stagedDeletions].reverse()) {
            await stagedDeletion.rollback().catch((error: unknown) => {
                this.backupLogger.error(
                    'Failed to roll back staged backup deletion for %s: %s',
                    stagedDeletion.id,
                    errorMessageOf(error) ?? String(error)
                );
            });
        }
    }

    private async commitStagedBackupDeletions(
        stagedDeletions: StagedBackupDeletion[],
        action: string
    ): Promise<void> {
        for (const stagedDeletion of stagedDeletions) {
            try {
                await stagedDeletion.commit();
            } catch (error: unknown) {
                this.backupLogger.warn(
                    'Deferred cleanup after %s for backup %s: %s',
                    action,
                    stagedDeletion.id,
                    errorMessageOf(error) ?? String(error)
                );
            }
        }
    }

    private async writeBackupChunk(
        stream: fs.WriteStream,
        chunk: Buffer
    ): Promise<void> {
        if (stream.write(chunk)) return;

        await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
                stream.off('error', onError);
                resolve();
            };
            const onError = (error: Error) => {
                stream.off('drain', onDrain);
                reject(error);
            };
            stream.once('drain', onDrain);
            stream.once('error', onError);
        });
    }

    private async deleteFileIfExists(filePath: string): Promise<void> {
        try {
            await fsPromises.unlink(filePath);
        } catch (error: unknown) {
            if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                this.backupLogger.warn(
                    'Failed to delete file %s during cleanup: %s',
                    filePath,
                    errorMessageOf(error) ?? String(error)
                );
            }
        }
    }

    // Only a real ENOENT means gone; EACCES/EIO/EMFILE are faults, so a present backup is not read as missing.
    private async backupFileExists(filePath: string): Promise<boolean> {
        try {
            await fsPromises.access(filePath);
            return true;
        } catch (error: unknown) {
            if ((error as NodeJS.ErrnoException)?.code === 'ENOENT')
                return false;
            throw RpcError.OperationFailed(
                `check backup file ${filePath}`,
                error
            );
        }
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}
