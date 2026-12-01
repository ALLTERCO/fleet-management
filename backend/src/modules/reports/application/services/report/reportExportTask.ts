/**
 * Single executor for a report export job, shared by the durable
 * graphile-worker task and the in-process fallback. Streams the export,
 * records the outcome in the job store, and pushes the terminal Report.Ready
 * event. Self-contained (no CommandSender) so it can run in a worker that
 * survives a restart. Explicit device selectors are stored as permanent
 * device.list ids and projected to current external ids at execution time.
 */

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../../platform/rpc/types/RpcError';
import {DomainError} from '../../../../../platform/shared/errors/domainError';
import {DevicesReportReadFacade} from '../../../../devices/public/facade/devices.reportRead.facade';
import {EnergyReportExportFacade} from '../../../../energy/public/facade/energy.reportExport.facade';
import {EnergyEngine} from './energyEngine';
import {EnvironmentEngine} from './environmentEngine';
import {generateIntervalReport} from './intervalEngine';
import {generatePerPhaseIntervalReport} from './intervalPerPhaseEngine';
import {projectCurrentReportSelectors} from './reportDeviceSelectors';
import {
    enterReportPhase,
    isReportCancelledError,
    type ReportJobContext,
    ReportJobContextFactory
} from './reportJobContext';
import {restoreReportSender} from './reportJobSender';
import {reportArtifactExpiresAt} from './reportRetention';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {
    ReportCoverageInterval,
    ReportMeasuredUsageCost
} from '../../../../../types/api/report';
import type {ReportExportPayload} from '../../../../energy/public/types/energy.reportExport.types';

export type ReportEngineMeta =
    | Awaited<ReturnType<EnergyEngine['generateEnergyReport']>>
    | Awaited<ReturnType<EnvironmentEngine['generateEnvironmentReport']>>
    | Awaited<ReturnType<typeof generateIntervalReport>>
    | Awaited<ReturnType<typeof generatePerPhaseIntervalReport>>;

/** Engine dispatch, injectable so the job lifecycle can be exercised without
 *  a database behind it. */
export type ReportEngineRunner = (
    kind: ReportExportPayload['kind'],
    rawParams: unknown,
    sender: Caller,
    context: ReportJobContext
) => Promise<ReportEngineMeta>;

/** What the job service and the outbox handler call to run one report export job. */
export interface ReportExportTaskContract {
    runReportExportJob(
        p: ReportExportPayload,
        runEngine?: ReportEngineRunner
    ): Promise<void>;
}

@Injectable()
export class ReportExportTask implements ReportExportTaskContract {
    public constructor(
        private readonly energyEngine: EnergyEngine,
        private readonly environmentEngine: EnvironmentEngine,
        private readonly jobContexts: ReportJobContextFactory,
        private readonly energyExport: EnergyReportExportFacade,
        private readonly devicesRead: DevicesReportReadFacade
    ) {}

    // An arrow field, not a method: it is the default of runReportExportJob's
    // engine argument and is passed on as a plain function.
    private readonly productionReportEngine: ReportEngineRunner = async (
        kind,
        rawParams,
        sender,
        context
    ) => {
        // energy_dump is the legacy per-phase 15-minute dump (kept for t6 and other
        // tenants whose integrations still call it); route it to the same per-phase
        // engine as interval + per_phase=true.
        const perPhase =
            kind === 'energy_dump' ||
            (rawParams as {per_phase?: boolean} | null)?.per_phase === true;
        if (kind === 'energy') {
            return this.energyEngine.generateEnergyReport(
                rawParams,
                sender,
                context
            );
        }
        if (kind === 'environment') {
            return this.environmentEngine.generateEnvironmentReport(
                rawParams,
                sender,
                context
            );
        }
        // interval + per_phase: keep phases as separate columns (fast path).
        const generate = perPhase
            ? generatePerPhaseIntervalReport
            : generateIntervalReport;
        return generate(rawParams, sender, context, this.energyExport);
    };

    public async runReportExportJob(
        p: ReportExportPayload,
        runEngine: ReportEngineRunner = this.productionReportEngine
    ): Promise<void> {
        try {
            if (await this.energyExport.isExportCancelled(p.jobId)) return;
            const context = this.jobContexts.createReportJobContext({
                jobId: p.jobId,
                userId: p.userId,
                kind: p.kind,
                orgId: p.orgId
            });
            await enterReportPhase(context, 'checking_data', {
                estimatedRows: context.estimatedRows
            });
            const rawParams = await executionParams(p);
            const {
                downloadUrl,
                bytes,
                htmlUrl,
                artifacts,
                coverage,
                measuredUsageCost,
                manifest
            } = await runReportExportPayload(
                p,
                rawParams,
                context,
                runEngine,
                this.energyExport
            );
            await context.throwIfCancelled();
            const published = await this.energyExport.markExportReady({
                jobId: p.jobId,
                userId: p.userId,
                organizationId: p.orgId,
                downloadUrl,
                bytes,
                htmlUrl,
                artifacts,
                coverage,
                measuredUsageCost,
                manifest
            });
            // A cancel that raced in keeps the job cancelled — never emit ready.
            if (!published) return;
            this.devicesRead.emitReportReady(p.orgId, p.userId, {
                jobId: p.jobId,
                status: 'ready',
                downloadUrl,
                htmlUrl: htmlUrl ?? null,
                artifacts: artifacts ?? null,
                bytes
            });
        } catch (err) {
            if (isReportCancelledError(err)) {
                await this.energyExport.cancelExportJob({
                    jobId: p.jobId,
                    userId: p.userId,
                    organizationId: p.orgId
                });
                this.devicesRead.emitReportReady(p.orgId, p.userId, {
                    jobId: p.jobId,
                    status: 'cancelled',
                    error: 'cancelled'
                });
                return;
            }
            const error = err instanceof Error ? err.message : String(err);
            const errorCode =
                err instanceof RpcError || err instanceof DomainError
                    ? err.code
                    : undefined;
            const recorded = await this.energyExport.markExportFailed({
                jobId: p.jobId,
                userId: p.userId,
                organizationId: p.orgId,
                error,
                errorCode
            });
            if (!recorded) return;
            this.devicesRead.emitReportReady(p.orgId, p.userId, {
                jobId: p.jobId,
                status: 'failed',
                error,
                errorCode
            });
        }
    }
}

async function runReportExportPayload(
    p: ReportExportPayload,
    rawParams: unknown,
    context: ReportJobContext,
    runEngine: ReportEngineRunner,
    energyExport: EnergyReportExportFacade
) {
    const sender = await restoreReportSender(p.sender);
    const meta = await runEngine(p.kind, rawParams, sender, context);
    const downloadUrl = energyExport.downloadUrlFor(meta.file);
    const htmlUrl =
        typeof meta.html_file === 'string'
            ? energyExport.downloadUrlFor(meta.html_file)
            : undefined;
    const namedOrMatching = (named: unknown, ext: RegExp) =>
        typeof named === 'string'
            ? energyExport.downloadUrlFor(named)
            : ext.test(meta.file)
              ? downloadUrl
              : undefined;
    const csvUrl = namedOrMatching(meta.csv_file, /\.csv(?:\.gz)?$/);
    const xlsxUrl = namedOrMatching(meta.xlsx_file, /\.xlsx$/);
    const pdfUrl = namedOrMatching(meta.pdf_file, /\.pdf$/);
    const artifacts = {
        ...(csvUrl ? {dataCsvGz: csvUrl} : {}),
        ...(htmlUrl ? {summaryHtml: htmlUrl} : {}),
        ...(xlsxUrl ? {workbookXlsx: xlsxUrl} : {}),
        ...(pdfUrl ? {documentPdf: pdfUrl} : {})
    };
    const coverage = reportCoverage(meta.coverage);
    const measuredCost = reportMeasuredUsageCost(meta.measured_usage_cost);
    return {
        downloadUrl,
        htmlUrl,
        bytes: meta.size ?? 0,
        artifacts,
        coverage,
        measuredUsageCost: measuredCost,
        manifest: {
            ...artifacts,
            bytes: meta.size ?? 0,
            expiresAt: reportArtifactExpiresAt(),
            report: {
                schema_version: meta.schema_version,
                calculation_version: meta.calculation_version,
                tariff_snapshot: meta.tariff_snapshot,
                emission_factors_g_per_kwh: meta.emission_factors_g_per_kwh,
                from: meta.from,
                to: meta.to,
                granularity: meta.granularity,
                total_consumption_kwh: meta.total_consumption_kwh,
                total_returned_kwh: meta.total_returned_kwh,
                total_cost: meta.total_cost,
                measured_usage_cost: measuredCost,
                coverage
            }
        }
    };
}

function reportMeasuredUsageCost(
    value: unknown
): ReportMeasuredUsageCost | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const cost = value as Partial<ReportMeasuredUsageCost>;
    if (
        typeof cost.amount !== 'number' ||
        typeof cost.roundedAmount !== 'number' ||
        typeof cost.currency !== 'string' ||
        typeof cost.fractionDigits !== 'number' ||
        !Number.isInteger(cost.fractionDigits) ||
        typeof cost.roundsToZeroAtMinorUnit !== 'boolean'
    ) {
        return undefined;
    }
    return cost as ReportMeasuredUsageCost;
}

function reportCoverage(value: unknown): ReportCoverageInterval | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const coverage = value as Partial<ReportCoverageInterval>;
    if (
        (coverage.status !== 'complete' && coverage.status !== 'partial') ||
        typeof coverage.requestedFrom !== 'string' ||
        typeof coverage.requestedTo !== 'string' ||
        typeof coverage.coveredFrom !== 'string' ||
        typeof coverage.coveredTo !== 'string' ||
        typeof coverage.fraction !== 'number'
    ) {
        return undefined;
    }
    return coverage as ReportCoverageInterval;
}

async function executionParams(p: ReportExportPayload): Promise<unknown> {
    if (p.logicalParams !== undefined) {
        return projectCurrentReportSelectors(p.logicalParams);
    }
    if (Object.hasOwn(p, 'rawParams')) return p.rawParams;
    throw new Error('Report export payload has no parameters');
}
