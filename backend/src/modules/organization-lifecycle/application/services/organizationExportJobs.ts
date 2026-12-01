import {createHash, randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';

import {
    ORGANIZATION_GET_EXPORT_PARAMS,
    ORGANIZATION_REQUEST_EXPORT_PARAMS,
    type OrganizationExportJob
} from '@contracts/organization';
import {Injectable} from '@nestjs/common';
import {
    callMethod,
    exportStatementTimeoutMs
} from '@platform/database/PostgresProvider';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';
import {emReportsPath} from '@platform/web/utils/webUploadPaths.util';
import archiver from 'archiver';

import {canManageOrganizationSettings} from '../../../identity-access/application/services/authz/evaluator/policies';
import {
    restoreCurrentUserAuthority,
    snapshotJobAuthority
} from '../../../organization/application/services/jobs/control';
import {OrganizationExport} from './organizationExport';

import type {JobAuthority} from '@modules/organization/public/types/organization.types';
import type {Caller} from '@platform/rpc/Caller';

const root = path.join(path.dirname(emReportsPath), 'organization-exports');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** The export worker's run, start and stop calls. */
interface OrganizationExportWorkerContract {
    runOnce(): Promise<number>;
    start(): Promise<void>;
    stop(): Promise<void>;
}

interface Claim extends OrganizationExportJob {
    organizationId: string;
    actorUserId: string;
    leaseToken: string;
    authority: Extract<JobAuthority, {kind: 'user'}>;
}

async function db<T>(
    method: string,
    params: Record<string, unknown>
): Promise<T> {
    const response = await callMethod(
        `organization.fn_export_job_${method}`,
        params
    );
    if (!response?.rows?.length)
        throw RpcError.OperationFailed('organization_export');
    return response.rows[0].result as T;
}

function jobDirectory(id: string): string {
    if (!uuid.test(id)) throw RpcError.InvalidParams('Invalid export ID');
    return path.join(root, id);
}

function exportActor(sender: Caller) {
    const organizationId = sender.getOrganizationId();
    const actorUserId = sender.getUserId();
    if (
        !sender.isAuthenticated() ||
        sender.isTrusted() ||
        sender.getPrincipalType() !== 'user' ||
        sender.hasCredentialBoundary() ||
        sender.getCredentialId() ||
        !organizationId ||
        !actorUserId ||
        !canManageOrganizationSettings(sender)
    )
        throw RpcError.PermissionDenied(sender.isAuthenticated());
    return {organizationId, actorUserId};
}

async function currentSender(sender: Caller): Promise<Caller> {
    const actor = exportActor(sender);
    const fresh = await restoreCurrentUserAuthority(
        snapshotJobAuthority(sender, actor.organizationId, 'execute')
    );
    if (!fresh) throw RpcError.PermissionDenied(true);
    exportActor(fresh);
    return fresh;
}

export async function requestOrganizationExport(
    params: unknown,
    sender: Caller
): Promise<OrganizationExportJob> {
    const input = validateOrThrow<{idempotencyKey: string}>(
        params,
        ORGANIZATION_REQUEST_EXPORT_PARAMS
    );
    const fresh = await currentSender(sender);
    const actor = exportActor(fresh);
    const result = await db<OrganizationExportJob & {error?: string}>('admit', {
        p_org: actor.organizationId,
        p_actor: actor.actorUserId,
        p_key: createHash('sha256').update(input.idempotencyKey).digest('hex'),
        p_authority: snapshotJobAuthority(
            fresh,
            actor.organizationId,
            'execute'
        )
    });
    if (result.error)
        throw RpcError.Domain('ResourceConflict', {
            details: {reason: result.error}
        });
    return result;
}

export async function getOrganizationExport(
    params: unknown,
    sender: Caller
): Promise<{job: OrganizationExportJob | null}> {
    const input = validateOrThrow<{exportId?: string}>(
        params ?? {},
        ORGANIZATION_GET_EXPORT_PARAMS
    );
    const actor = exportActor(await currentSender(sender));
    return {
        job: await db<OrganizationExportJob | null>('get', {
            p_org: actor.organizationId,
            p_actor: actor.actorUserId,
            p_id: input.exportId ?? null
        })
    };
}

export async function openOrganizationExport(exportId: string, sender: Caller) {
    const actor = exportActor(await currentSender(sender));
    jobDirectory(exportId);
    const artifact = await db<{
        id: string;
        leaseToken: string;
        archiveBytes: number;
    } | null>('download', {
        p_org: actor.organizationId,
        p_actor: actor.actorUserId,
        p_id: exportId
    });
    if (!artifact || !uuid.test(artifact.leaseToken))
        throw RpcError.NotFound('organization_export');
    const filename = path.join(
        jobDirectory(exportId),
        `${artifact.leaseToken}.zip`
    );
    if ((await fs.realpath(filename)) !== filename)
        throw RpcError.NotFound('organization_export');
    const handle = await fs.open(
        filename,
        constants.O_RDONLY | constants.O_NOFOLLOW
    );
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== Number(artifact.archiveBytes))
            throw RpcError.NotFound('organization_export');
        // Recheck after opening so a concurrent expiry or closure cannot start a new download.
        if (
            !(await db('download', {
                p_org: actor.organizationId,
                p_actor: actor.actorUserId,
                p_id: exportId
            }))
        )
            throw RpcError.NotFound('organization_export');
        return {
            handle,
            bytes: stat.size,
            organizationId: actor.organizationId,
            checkAccess: async () => {
                await currentSender(sender);
                const current = await db<{leaseToken: string} | null>(
                    'download',
                    {
                        p_org: actor.organizationId,
                        p_actor: actor.actorUserId,
                        p_id: exportId
                    }
                );
                if (!current || current.leaseToken !== artifact.leaseToken)
                    throw RpcError.NotFound('organization_export');
            }
        };
    } catch (error) {
        await handle.close();
        throw error;
    }
}

export async function packageOrganizationExport(input: {
    directory: string;
    filename: string;
    signal: AbortSignal;
    checkAuthority(): Promise<void>;
}): Promise<number> {
    const manifest = JSON.parse(
        await fs.readFile(path.join(input.directory, 'manifest.json'), 'utf8')
    );
    if (manifest.complete !== true || manifest.status !== 'complete')
        throw new Error('organization_export_incomplete');
    const archive = archiver('zip', {forceZip64: true, store: true});
    const destination = await fs.open(input.filename, 'wx', 0o600);
    const output = destination.createWriteStream();
    archive.on('warning', (error) => archive.destroy(error));
    const writing = pipeline(archive, output, {signal: input.signal});
    // Attach immediately; archive enumeration can fail before finalization.
    void writing.catch(() => {});
    try {
        for await (const entry of await fs.opendir(input.directory, {
            recursive: true
        })) {
            await input.checkAuthority();
            input.signal.throwIfAborted();
            const filename = path.join(entry.parentPath, entry.name);
            const relative = path
                .relative(input.directory, filename)
                .split(path.sep)
                .join('/');
            if (entry.isDirectory()) continue;
            if (
                !entry.isFile() ||
                relative.startsWith('.') ||
                !/^(manifest\.json|datasets\/[a-z0-9-]+\.ndjson|schemas\/[a-z0-9-]+\.json|files\/[a-zA-Z0-9_-]+)$/.test(
                    relative
                )
            )
                throw new Error('organization_export_invalid_archive_entry');
            const source = await fs.open(
                filename,
                constants.O_RDONLY | constants.O_NOFOLLOW
            );
            const stream = source.createReadStream({signal: input.signal});
            const consumed = new Promise<void>((resolve, reject) => {
                stream.once('end', resolve);
                stream.once('error', reject);
            });
            try {
                archive.append(stream, {name: relative, mode: 0o600});
                await Promise.race([consumed, writing]);
            } finally {
                stream.destroy();
                await source.close();
            }
        }
        await input.checkAuthority();
        await Promise.race([archive.finalize(), writing]);
        await writing;
        const file = await fs.open(input.filename, 'r');
        try {
            await file.sync();
        } finally {
            await file.close();
        }
        return (await fs.stat(input.filename)).size;
    } catch (error) {
        archive.destroy(
            error instanceof Error
                ? error
                : new Error('organization_export_archive_failed')
        );
        await writing.catch(() => {});
        await fs.rm(input.filename, {force: true});
        throw error;
    } finally {
        await destination.close();
    }
}

export async function revokeOrganizationExports(
    organizationId?: string
): Promise<void> {
    for (;;) {
        const response = await callMethod(
            'organization.fn_export_job_cleanup',
            {p_org: organizationId ?? null}
        );
        const jobs = response?.rows as
            | Array<{result: {id: string}}>
            | undefined;
        if (!jobs)
            throw RpcError.OperationFailed('organization_export_cleanup');
        for (const {result} of jobs) {
            await fs.rm(jobDirectory(result.id), {
                recursive: true,
                force: true
            });
            if (!(await db('purged', {p_id: result.id})))
                throw RpcError.OperationFailed('organization_export_cleanup');
        }
        if (jobs.length < 100) return;
    }
}

/** The failure code a job settles with when its run throws. */
function exportFailureCode(error: unknown, signal: AbortSignal) {
    return error instanceof Error &&
        error.message === 'organization_export_incomplete'
        ? 'incomplete_export'
        : error instanceof Error &&
            error.message === 'organization_export_device_purge_pending'
          ? 'device_purge_pending'
          : signal.aborted
            ? 'export_cancelled'
            : 'export_failed';
}

/** Claims queued organization exports, packages them and settles each job, one at a time under the leader. */
@Injectable()
export class OrganizationExportWorker
    implements OrganizationExportWorkerContract
{
    private readonly logger = getLogger('OrganizationExportWorker');
    private readonly workerId = randomUUID();
    private inFlight: Promise<number> | undefined;
    private stopping = false;
    private controller: AbortController | undefined;
    private readonly worker: LeaderPollHandle;

    public constructor(
        private readonly organizationExport: OrganizationExport,
        private readonly leaderPollWorker: LeaderPollWorker
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: 'organization-export',
            logger: this.logger,
            pollIntervalMs: () => 5000,
            tick: () => this.runOnce()
        });
    }

    public runOnce(): Promise<number> {
        if (this.stopping) return Promise.resolve(0);
        if (!this.inFlight)
            this.inFlight = this.execute().finally(() => {
                this.inFlight = undefined;
            });
        return this.inFlight;
    }

    public async start(): Promise<void> {
        this.stopping = false;
        await this.worker.start();
    }

    public async stop(): Promise<void> {
        this.stopping = true;
        this.worker.stop();
        this.controller?.abort();
        await this.inFlight;
    }

    private async execute(): Promise<number> {
        await revokeOrganizationExports();
        const claim = await db<Claim | null>('claim', {
            p_worker: this.workerId
        });
        if (!claim) return 0;
        const directory = jobDirectory(claim.id);
        if (!uuid.test(claim.leaseToken))
            throw new Error('organization_export_invalid_claim');
        const attempt = path.join(directory, claim.leaseToken);
        const filename = path.join(directory, `${claim.leaseToken}.zip`);
        this.controller = new AbortController();
        const signal = AbortSignal.any([
            this.controller.signal,
            AbortSignal.timeout(exportStatementTimeoutMs())
        ]);
        const refreshSender = async () => {
            signal.throwIfAborted();
            if (
                !(await db('renew', {
                    p_id: claim.id,
                    p_token: claim.leaseToken
                }))
            )
                throw new Error('organization_export_lease_lost');
            const fresh = await restoreCurrentUserAuthority(claim.authority);
            if (!fresh) throw RpcError.PermissionDenied(true);
            const actor = exportActor(fresh);
            if (
                actor.organizationId !== claim.organizationId ||
                actor.actorUserId !== claim.actorUserId
            )
                throw RpcError.PermissionDenied(true);
            return fresh;
        };
        const heartbeat = setInterval(() => {
            void db<boolean>('renew', {
                p_id: claim.id,
                p_token: claim.leaseToken
            }).then(
                (valid) => {
                    if (!valid) this.controller?.abort();
                },
                () => this.controller?.abort()
            );
        }, 15_000);
        heartbeat.unref();
        try {
            const sender = await refreshSender();
            await fs.mkdir(root, {recursive: true, mode: 0o700});
            const stat = await fs.stat(root);
            if (
                (await fs.realpath(root)) !== root ||
                (stat.mode & 0o077) !== 0 ||
                stat.uid !== process.getuid?.()
            )
                throw new Error('organization_export_private_root_required');
            await fs.mkdir(directory, {recursive: true, mode: 0o700});
            await fs.mkdir(attempt, {mode: 0o700});
            const prepared =
                await this.organizationExport.prepareOrganizationExport({
                    sender,
                    stagingParent: attempt,
                    signal,
                    refreshSender
                });
            const bytes = await packageOrganizationExport({
                directory: prepared.directory,
                filename,
                signal,
                checkAuthority: async () => {
                    await refreshSender();
                }
            });
            await refreshSender();
            if (
                !(await db('settle', {
                    p_id: claim.id,
                    p_token: claim.leaseToken,
                    p_state: 'ready',
                    p_failure: null,
                    p_bytes: bytes
                }))
            )
                throw new Error('organization_export_lease_lost');
        } catch (error) {
            await fs.rm(filename, {force: true});
            const failureCode = exportFailureCode(error, signal);
            await db('settle', {
                p_id: claim.id,
                p_token: claim.leaseToken,
                p_state: 'failed',
                p_failure: failureCode,
                p_bytes: null
            });
            this.logger.warn(
                'Organization export failed for job %s (%s)',
                claim.id,
                error instanceof Error ? error.name : 'unknown'
            );
        } finally {
            clearInterval(heartbeat);
            this.controller = undefined;
            await fs.rm(attempt, {recursive: true, force: true});
        }
        return 1;
    }
}
