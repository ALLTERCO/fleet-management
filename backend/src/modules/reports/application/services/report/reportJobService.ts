// The single report-generation entrypoint. report.Generate and
// reporttemplate.Run both start jobs through here, so there is exactly one
// dispatch path for every report kind.

import {createHash, randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    REPORT_GENERATE_UNIFIED_PARAMS_SCHEMA,
    type ReportGenerateUnifiedParams
} from '../../../../../types/api/report';
import {AlertsNotificationsFacade} from '../../../../alerts-notifications/public/facade/alertsNotifications.facade';
import {EnergyReportExportFacade} from '../../../../energy/public/facade/energy.reportExport.facade';
import {eventOrgId} from './engineHelpers';
import {snapshotLogicalReportSelectors} from './reportDeviceSelectors';
import {ReportExportTask} from './reportExportTask';
import {snapshotReportSender} from './reportJobSender';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {EngineReportExportPayload} from '../../../../energy/public/types/energy.reportExport.types';

export interface ReportJobHandle {
    jobId: string;
    status: 'pending';
}

/** Seams the RPC surface does not own, so the job lifecycle stays testable
 *  without a database or a running worker behind it. */
export interface ReportJobServiceDeps {
    snapshotSelectors(rawParams: unknown): Promise<unknown>;
    enqueue(payload: EngineReportExportPayload, jobKey: string): Promise<void>;
}

/** What report.Generate and reporttemplate.Run start jobs through. */
export interface ReportJobStarter {
    readonly productionDeps: ReportJobServiceDeps;
    startReportJob(
        rawParams: unknown,
        sender: Caller,
        deps?: ReportJobServiceDeps
    ): Promise<ReportJobHandle>;
}

// Key order is not part of a request's identity, so sort before hashing.
function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(',')}]`;
    }
    if (value && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(
                ([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`
            );
        return `{${entries.join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
}

/** Same tenant, same caller, same report, same params — same running job. */
export function reportRequestFingerprint(input: {
    orgId: string | null;
    userId: string;
    params: ReportGenerateUnifiedParams;
}): string {
    return createHash('sha256')
        .update(
            canonicalJson({
                orgId: input.orgId,
                userId: input.userId,
                kind: input.params.kind,
                params: input.params
            })
        )
        .digest('hex');
}

/** Starts report jobs: validates the request, records the job and queues it. */
@Injectable()
export class ReportJobService implements ReportJobStarter {
    private readonly logger = getLogger('reportJobService');

    public constructor(
        private readonly exportTask: ReportExportTask,
        private readonly alertsNotifications: AlertsNotificationsFacade,
        private readonly energyExport: EnergyReportExportFacade
    ) {}

    public readonly productionDeps: ReportJobServiceDeps = {
        snapshotSelectors: snapshotLogicalReportSelectors,
        enqueue: (payload, jobKey) => this.enqueueEngineExport(payload, jobKey)
    };

    // A report job in flight: its identity plus the validated request to run.
    private async enqueueEngineExport(
        payload: EngineReportExportPayload,
        jobKey: string
    ): Promise<void> {
        try {
            await this.alertsNotifications.enqueueReportExport(payload, jobKey);
        } catch (err) {
            this.logger.warn(
                'report export enqueue failed, running in-process: %s',
                err instanceof Error ? err.message : String(err)
            );
            void this.exportTask.runReportExportJob(payload);
        }
    }

    // Start a report job from a unified report request. Returns a jobId
    // immediately; the result lands in the job record (read via report.GetReport).
    public async startReportJob(
        rawParams: unknown,
        sender: Caller,
        deps: ReportJobServiceDeps = this.productionDeps
    ): Promise<ReportJobHandle> {
        const params = validateOrThrow<ReportGenerateUnifiedParams>(
            rawParams,
            REPORT_GENERATE_UNIFIED_PARAMS_SCHEMA
        );
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        const orgId = eventOrgId(sender);
        const fingerprint = reportRequestFingerprint({orgId, userId, params});
        const jobId = randomUUID();
        // Record first: a duplicate caller gets this id and GetReport must find it.
        await this.energyExport.createExportJob({
            jobId,
            userId,
            organizationId: orgId
        });
        const owner = await this.energyExport.claimExportJobKey(
            fingerprint,
            jobId
        );
        if (owner !== jobId) {
            // Collapsed onto a live identical run: no second job.
            await this.energyExport.deleteExportJob(jobId);
            return {jobId: owner, status: 'pending'};
        }
        try {
            const logicalParams = await deps.snapshotSelectors(params);
            await deps.enqueue(
                {
                    kind: params.kind,
                    jobId,
                    userId,
                    orgId,
                    logicalParams,
                    sender: snapshotReportSender(sender)
                },
                fingerprint
            );
        } catch (err) {
            // Nothing was queued, so leave neither a job nor a claim behind.
            await this.energyExport.releaseExportJobKey(fingerprint, jobId);
            await this.energyExport.deleteExportJob(jobId);
            throw err;
        }
        return {jobId, status: 'pending'};
    }
}
