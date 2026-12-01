import {IdentityAccessZitadelFacade} from '@modules/identity-access/public/facade/identityAccess.zitadel.facade';
import {PlacesDashboardsPathsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.paths.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {
    ensureDeletionJournal,
    journalReadiness
} from '../services/organizationDeletionJournal';
import {purgeOrganizationFiles} from '../services/organizationDeletionResources';
import {revokeOrganizationExports} from '../services/organizationExportJobs';

interface Claim {
    operationId: string;
    leaseToken: string;
    organizationId: string;
    generation: string;
    state: 'deleting' | 'awaiting_handlers';
    activityCount: number;
    steps: Record<string, string>;
}
interface RedisScope {
    organizationId: string;
    generation: string;
    deviceIds: readonly number[];
}
export interface OrganizationDeletionRuntime {
    purgeBackups(input: {
        organizationId: string;
        signal: AbortSignal;
        assertFence(): Promise<void>;
        capturedDeviceIds: readonly number[];
        capturedExternalIds: readonly string[];
    }): Promise<{deleted: number; verifiedAbsent: true}>;
    installRedisFence(input: RedisScope): Promise<void>;
    purgeRedis(
        input: RedisScope & {
            externalIds: readonly string[];
            signal: AbortSignal;
            assertFence(): Promise<void>;
        }
    ): Promise<{verifiedAbsent: true}>;
}

/** The deletion worker's runtime, readiness, admission fence, restore reconcile and run calls. */
interface OrganizationDeletionWorkerContract {
    configureRuntime(value: OrganizationDeletionRuntime): void;
    getDeletionReadiness(): Promise<{ready: boolean; reason: string}>;
    installAdmissionFence(input: {
        operationId: string;
        subject: string;
        issuer: string;
    }): Promise<void>;
    reconcileForRestore(): Promise<void>;
    runOnce(): Promise<number>;
    start(): Promise<void>;
    stop(): Promise<void>;
}

async function db<T>(
    method: string,
    params: Record<string, unknown>
): Promise<T> {
    const response = await callMethod(
        `organization.fn_deletion_${method}`,
        params
    );
    const result = response?.rows?.[0]?.result;
    if (!result || result.error)
        throw new Error(
            result?.error ?? 'organization_deletion_invalid_response'
        );
    return result as T;
}

/** Runs claimed organization deletions through every cleanup handler, one at a time under the leader. */
@Injectable()
export class OrganizationDeletionWorker
    implements OrganizationDeletionWorkerContract
{
    private runtime: OrganizationDeletionRuntime | undefined;
    private readonly logger = getLogger('OrganizationDeletionWorker');
    private inFlight: Promise<number> | undefined;
    private stopping = false;
    private readonly worker: LeaderPollHandle;

    public constructor(
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly zitadelService: IdentityAccessZitadelFacade,
        private readonly placesPaths: PlacesDashboardsPathsFacade
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: 'organization-deletion',
            logger: this.logger,
            pollIntervalMs: () => 5000,
            tick: () => this.runOnce()
        });
    }

    public configureRuntime(value: OrganizationDeletionRuntime): void {
        this.runtime = value;
    }
    public async getDeletionReadiness(): Promise<{
        ready: boolean;
        reason: string;
    }> {
        if (tuning.redis.disabled)
            return {ready: false, reason: 'redis_disabled'};
        if (!this.runtime || typeof this.runtime.purgeBackups !== 'function')
            return {ready: false, reason: 'backup_handler_unavailable'};
        if (
            typeof this.runtime.installRedisFence !== 'function' ||
            typeof this.runtime.purgeRedis !== 'function'
        )
            return {ready: false, reason: 'redis_handler_unavailable'};
        try {
            if (!(await journalReadiness()))
                return {ready: false, reason: 'journal_unavailable'};
        } catch {
            return {ready: false, reason: 'journal_unavailable'};
        }
        return {ready: true, reason: 'ready'};
    }

    public async installAdmissionFence(input: {
        operationId: string;
        subject: string;
        issuer: string;
    }): Promise<void> {
        if (!this.runtime)
            throw new Error('organization_deletion_runtime_unavailable');
        const scope = await db<RedisScope>('admission_fence', {
            p_operation_id: input.operationId,
            p_subject: input.subject,
            p_issuer: input.issuer
        });
        await this.runtime.installRedisFence(scope);
    }

    public async reconcileForRestore(): Promise<void> {
        for (;;) {
            const {pending} = await db<{pending: number}>('pending_count', {});
            if (!Number.isSafeInteger(pending) || pending < 0)
                throw new Error('organization_deletion_pending_count_invalid');
            if (pending === 0) return;
            if (!(await this.getDeletionReadiness()).ready)
                throw new Error(
                    'organization_deletion_restore_handlers_unavailable'
                );
            if (!(await this.runOnce()))
                throw new Error(
                    'organization_deletion_restore_cleanup_pending'
                );
        }
    }

    public runOnce(): Promise<number> {
        if (this.stopping) return Promise.resolve(0);
        if (!this.inFlight)
            this.inFlight = this.executeOne().finally(() => {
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
        await this.inFlight;
    }

    private async executeOne(): Promise<number> {
        if (!(await this.getDeletionReadiness()).ready || !this.runtime)
            return 0;
        const response = await callMethod('organization.fn_deletion_claim', {});
        const claim = response?.rows?.[0]?.result as Claim | null | undefined;
        if (!claim) return 0;
        const params = {
            p_operation_id: claim.operationId,
            p_lease_token: claim.leaseToken
        };
        const handlers = this.runtime;
        const signal = AbortSignal.timeout(55000);
        const assertFence = async () => {
            signal.throwIfAborted();
            const result = await db<{valid: boolean}>('renew', params);
            if (!result.valid)
                throw new Error('organization_deletion_stale_or_active_writer');
        };
        const ack = async (name: string) => {
            await assertFence();
            await db('step_ack', {...params, p_name: name});
        };
        try {
            await ensureDeletionJournal(claim);
            const resources: Array<{
                deviceId: number;
                externalId: string | null;
            }> = [];
            let after: number | null = null;
            for (;;) {
                const page: {resources: typeof resources} = await db(
                    'resource_page',
                    {...params, p_after: after}
                );
                resources.push(...page.resources);
                if (page.resources.length < 512) break;
                after = page.resources[page.resources.length - 1].deviceId;
            }
            const deviceIds = resources.map((resource) => resource.deviceId);
            const externalIds = resources.flatMap((resource) =>
                resource.externalId ? [resource.externalId] : []
            );
            const scope = {
                organizationId: claim.organizationId,
                generation: claim.generation,
                deviceIds
            };
            await handlers.installRedisFence(scope);
            await assertFence();
            if (claim.steps.delayed_writers !== 'succeeded')
                await ack('delayed_writers');
            if (claim.steps.archives !== 'succeeded') {
                await revokeOrganizationExports(claim.organizationId);
                await assertFence();
                const backups = await handlers.purgeBackups({
                    organizationId: claim.organizationId,
                    signal,
                    assertFence,
                    capturedDeviceIds: deviceIds,
                    capturedExternalIds: externalIds
                });
                if (backups.verifiedAbsent !== true)
                    throw new Error('organization_deletion_backup_residue');
                await purgeOrganizationFiles(this.placesPaths, {
                    operationId: claim.operationId,
                    leaseToken: claim.leaseToken,
                    organizationId: claim.organizationId,
                    signal,
                    assertFence
                });
                await ack('archives');
            }
            if (claim.steps.provider !== 'succeeded') {
                const provider =
                    await this.zitadelService.purgeOrganizationFleetAuthorizations(
                        {
                            organizationId: claim.organizationId,
                            signal,
                            assertFence
                        }
                    );
                if (provider.verifiedAbsent !== true)
                    throw new Error('organization_deletion_provider_residue');
                await ack('provider');
            }
            if (claim.state === 'deleting') {
                await assertFence();
                const result = await db<{stage: string}>('sql_run', params);
                if (result.stage === 'pending_sql') return 1;
                if (result.stage !== 'sql_core_deleted')
                    throw new Error('organization_deletion_sql_unacknowledged');
            }
            if (claim.steps.redis !== 'succeeded') {
                await assertFence();
                const redis = await handlers.purgeRedis({
                    ...scope,
                    externalIds,
                    signal,
                    assertFence
                });
                if (redis.verifiedAbsent !== true)
                    throw new Error('organization_deletion_redis_residue');
                await ack('redis');
            }
            return 1;
        } catch (error) {
            await db('release', {
                ...params,
                p_failure_code: 'cleanup_retry_required'
            });
            throw error;
        }
    }
}
