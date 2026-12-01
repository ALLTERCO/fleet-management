/**
 * Report namespace — owns the Report.* RPC surface and its export pipeline.
 *
 * Exposed methods: Describe, Generate (unified front door, async),
 * GetReport, Cancel, SuggestTimeShift, PurgeReports.
 *
 * Owns the report-specific helpers (CSV writer, filename sanitizer,
 * device-name cache, tariff / imbalance tables).
 *
 * Permissions: `mapLegacyComponentName('report')` returns null, so every
 * method carries an explicit decorator (`@Component.CrudPermission` for
 * all non-Purge methods, `@Component.CheckPermissions`
 * for admin-only PurgeReports). All report-generating methods filter the
 * config's shellyID list through `scopeShellyIDs(sender)` before running,
 * so a non-admin only dumps devices their CRUD scope allows.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {UPLOADS_DIR as PLUGIN_UPLOADS} from '../../../../../platform/shared/csvExport';
import {
    REPORT_DESCRIBE,
    REPORT_GENERATE_UNIFIED_PARAMS_SCHEMA,
    REPORT_PURGE_PARAMS_SCHEMA,
    type ReportGenerateParams,
    type ReportGenerateUnifiedParams,
    type ReportSuggestTimeShiftResponse
} from '../../../../../types/api/report';
import {
    ReportCancelParamsSchemaDto,
    ReportDeleteParamsSchemaDto,
    ReportGetReportParamsSchemaDto,
    ReportSuggestTimeShiftParamsSchemaDto
} from '../../../../../types/api/report.params.dto';
import {EnergyFacade} from '../../../../energy/public/facade/energy.facade';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {DashboardCarbonContext} from '../report/dashboardCarbonContext';
import {resolveScopeForGenerate} from '../report/engineHelpers';
import {ReportJobService} from '../report/reportJobService';
import {TimeShiftSuggester} from '../report/suggestTimeShift';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {ExportJob} from '../../../../energy/public/types/energy.exportJob.types';

// Local `resolveDeviceIds` removed in Phase 7: report methods now call
// `PostgresProvider.resolveDeviceIds` directly. Same shape, same DB
// batch fetch — one source of truth for this mapping.
//
// Device-name cache is per-call (a fresh `Map` allocated at the top of
// each report handler) — earlier a shared module-level LRU caused
// concurrent reports to race: report A's `clear()` would wipe entries
// report B had just batched, forcing B into the shellyID-as-name
// fallback and corrupting B's CSV. Per-call Maps eliminate the race and
// have no growth pressure because each handler also throws on
// >2M-row results well before a name cache would matter.

@Injectable()
export default class ReportComponent extends Component {
    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly energy: EnergyFacade,
        private readonly reportJobs: ReportJobService,
        private readonly timeShifts: TimeShiftSuggester,
        private readonly dashboardCarbon: DashboardCarbonContext
    ) {
        super('report', {set_config_methods: false, auto_apply_config: false});
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canCrossOrganizationBoundary(
        this: ReportComponent,
        sender: Caller
    ): boolean {
        return this.identityAccess.canCrossOrganizationBoundary(sender);
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return REPORT_DESCRIBE;
    }

    // THE unified report endpoint. Returns a jobId immediately and runs the
    // report off the request path; the result (or failure) lands in the job
    // record, which the caller reads via GetReport. `kind` selects the report.
    @Component.Expose('Generate')
    @Component.CrudPermission('reports', 'update')
    @Component.RateLimit('expensive')
    async generate(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<ReportGenerateUnifiedParams>(
            rawParams,
            REPORT_GENERATE_UNIFIED_PARAMS_SCHEMA
        );
        return this.reportJobs.startReportJob(params, sender);
    }

    // Fetch a report started by Generate. Owner-checked: a caller only sees
    // their own jobs. Returns the download URL once the file is ready.
    @Component.Expose('GetReport', {params: ReportGetReportParamsSchemaDto})
    @Component.CrudPermission('reports', 'update')
    async getReport(rawParams: ReportGetReportParamsSchemaDto, sender: Caller) {
        const {jobId} = rawParams;
        const job = await this.energy.getExportJob(jobId);
        if (!job || !this.canAccessExportJob(job, sender)) {
            throw RpcError.NotFound('report_job');
        }
        return {
            jobId: job.jobId,
            status: job.status,
            downloadUrl: job.downloadUrl ?? null,
            htmlUrl: job.htmlUrl ?? null,
            artifacts: job.artifacts ?? null,
            coverage: job.coverage ?? null,
            measuredUsageCost: job.measuredUsageCost ?? null,
            manifest: job.manifest ?? null,
            progress: job.progress ?? null,
            expiresAt: job.expiresAt ?? null,
            bytes: job.bytes ?? null,
            error: job.error ?? null,
            errorCode: job.errorCode ?? null
        };
    }

    @Component.Expose('Cancel', {params: ReportCancelParamsSchemaDto})
    @Component.CrudPermission('reports', 'update')
    async cancel(rawParams: ReportCancelParamsSchemaDto, sender: Caller) {
        const {jobId} = rawParams;
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        const existing = await this.energy.getExportJob(jobId);
        if (!existing || !this.canAccessExportJob(existing, sender)) {
            throw RpcError.NotFound('report_job');
        }
        const job = await this.energy.cancelExportJob({
            jobId,
            userId,
            organizationId: existing.organizationId
        });
        if (!job || job.userId !== userId) {
            throw RpcError.NotFound('report_job');
        }
        return {
            jobId: job.jobId,
            status: job.status
        };
    }

    @Component.Expose('Delete', {params: ReportDeleteParamsSchemaDto})
    @Component.CrudPermission('reports', 'update')
    async delete(rawParams: ReportDeleteParamsSchemaDto, sender: Caller) {
        const {jobId} = rawParams;
        const job = await this.energy.getExportJob(jobId);
        if (!job || !this.canAccessExportJob(job, sender)) {
            throw RpcError.NotFound('report_job');
        }
        if (job.status === 'pending') {
            throw RpcError.OperationFailed(
                'report delete',
                'cancel the running report first'
            );
        }
        const filenames = reportArtifactFilenames(job);
        const failedFiles: string[] = [];
        for (const filename of filenames) {
            if (!(await this.deleteOwnedReportFile(filename, job))) {
                failedFiles.push(filename);
            }
        }
        if (failedFiles.length > 0) {
            throw RpcError.OperationFailed(
                'report delete',
                `${failedFiles.length} file(s) could not be deleted`
            );
        }
        await this.energy.deleteExportJob(jobId);
        return {success: true, jobId, deletedFiles: filenames.length};
    }

    @Component.Expose('SuggestTimeShift', {
        params: ReportSuggestTimeShiftParamsSchemaDto
    })
    @Component.CrudPermission('reports', 'read')
    async suggestTimeShift(
        params: ReportSuggestTimeShiftParamsSchemaDto,
        sender: Caller
    ): Promise<ReportSuggestTimeShiftResponse> {
        const {shellyIDs} = await resolveScopeForGenerate(
            {
                ...params,
                metrics: ['consumption'],
                granularity: 'hour'
            } as ReportGenerateParams,
            sender
        );
        const {internalIds} =
            await PostgresProvider.resolveDeviceIds(shellyIDs);
        if (!internalIds.length) return {plan: null};

        const fromDate = new Date(params.from);
        const toDate = new Date(params.to);
        if (
            !Number.isFinite(fromDate.getTime()) ||
            !Number.isFinite(toDate.getTime())
        ) {
            throw RpcError.InvalidParams('from/to must be ISO timestamps');
        }
        if (toDate.getTime() <= fromDate.getTime()) {
            throw RpcError.InvalidParams('to must be after from');
        }
        const carbonContext =
            await this.dashboardCarbon.fetchDashboardCarbonContext(
                params.dashboardId,
                requireOrganizationId(sender)
            );
        const plan = await this.timeShifts.suggestTimeShift({
            deviceIds: internalIds,
            from: fromDate,
            to: toDate,
            factorGPerKWh: carbonContext.lbmGPerKWh,
            maxShiftableKWh:
                params.maxShiftableKWh ?? tuning.energy.timeShiftMaxKWh,
            carbon: {
                zoneCode: tuning.electricityMaps.zone,
                apiKey: tuning.electricityMaps.apiKey,
                apiUrl: tuning.electricityMaps.url,
                timeoutMs: tuning.electricityMaps.timeoutMs
            }
        });
        return {plan};
    }

    @Component.Expose('PurgeReports')
    @Component.CheckPermissions(ReportComponent.canCrossOrganizationBoundary)
    async purgeReports(rawParams: unknown) {
        validateOrThrow<Record<string, never>>(
            rawParams ?? {},
            REPORT_PURGE_PARAMS_SCHEMA
        );
        try {
            const fnames = await this.listPurgeableReportFiles();
            const {deletedFiles, failedFiles} =
                await this.deleteReportFiles(fnames);

            // Fail loud so the caller can retry the on-disk purge.
            if (failedFiles.length > 0) {
                throw RpcError.OperationFailed(
                    `purge reports: ${failedFiles.length} file(s) could not be deleted`
                );
            }

            return {success: true, deletedFiles, deletedDb: false};
        } catch (err) {
            if (err instanceof RpcError) throw err;
            throw RpcError.OperationFailed('purge reports', err);
        }
    }

    // CSV, HTML, XLSX and PDF report artifacts share the uploads directory.
    private async listPurgeableReportFiles(): Promise<string[]> {
        const files = await fs.readdir(PLUGIN_UPLOADS);
        return files.filter((f) => {
            const lower = f.toLowerCase();
            return (
                lower.endsWith('.csv') ||
                lower.endsWith('.csv.gz') ||
                lower.endsWith('.html') ||
                lower.endsWith('.xlsx') ||
                lower.endsWith('.pdf') ||
                lower.endsWith('.pdf.tmp')
            );
        });
    }

    private async deleteReportFiles(
        fnames: string[]
    ): Promise<{deletedFiles: number; failedFiles: string[]}> {
        const failedFiles: string[] = [];
        const results = await Promise.all(
            fnames.map((fname) => this.deleteReportFile(fname))
        );
        for (let i = 0; i < results.length; i++) {
            if (!results[i]) failedFiles.push(fnames[i]);
        }
        return {
            deletedFiles: results.filter(Boolean).length,
            failedFiles
        };
    }

    private async deleteReportFile(fname: string): Promise<boolean> {
        try {
            await fs.unlink(path.join(PLUGIN_UPLOADS, fname));
            return true;
        } catch (err) {
            // Already gone counts as deleted; only a real error blocks purge.
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true;
            this.logger.error(`Failed to delete report file ${fname}`, {err});
            return false;
        }
    }

    private async deleteOwnedReportFile(
        filename: string,
        job: ExportJob
    ): Promise<boolean> {
        const filePath = path.join(PLUGIN_UPLOADS, filename);
        try {
            const owned = await this.energy.isExportOwner(
                filename,
                job.userId,
                job.organizationId ?? undefined
            );
            const exists = await fs
                .stat(filePath)
                .then(() => true)
                .catch((error: NodeJS.ErrnoException) => {
                    if (error.code === 'ENOENT') return false;
                    throw error;
                });
            if (exists && !owned) {
                throw new Error('artifact owner does not match report owner');
            }
            if (exists) await fs.unlink(filePath);
            if (owned) await this.energy.unbindExportOwner(filename);
            return true;
        } catch (err) {
            this.logger.error(`Failed to delete report file ${filename}`, {
                err
            });
            return false;
        }
    }

    private canAccessExportJob(
        job: {userId: string; organizationId: string | null},
        sender: Caller
    ): boolean {
        if (job.userId !== sender.getUserId()) return false;
        if (this.identityAccess.canCrossOrganizationBoundary(sender))
            return true;
        return (
            job.organizationId !== null &&
            job.organizationId === sender.getOrganizationId()
        );
    }
}

const REPORT_ARTIFACT_RE = /\.(csv(?:\.gz)?|html|xlsx|pdf)$/i;

function reportArtifactFilenames(job: ExportJob): string[] {
    const candidates = [
        job.downloadUrl,
        job.htmlUrl,
        ...Object.values(job.artifacts ?? {}),
        ...Object.values(job.manifest ?? {}).filter(
            (value): value is string => typeof value === 'string'
        )
    ];
    const filenames = new Set<string>();
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const filename = path.basename(candidate);
        if (REPORT_ARTIFACT_RE.test(filename)) filenames.add(filename);
    }
    return [...filenames];
}
