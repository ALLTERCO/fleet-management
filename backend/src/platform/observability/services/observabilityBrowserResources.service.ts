import {Injectable} from '@nestjs/common';

import type {
    BrowserResourceReport,
    SystemBrowserResourcesResponse
} from '../../../types/api/system';

interface ReportOwner {
    connectionId: string;
    signal: AbortSignal;
    isResumable: boolean;
    sender: {getOrganizationId(): string | undefined};
}
interface StoredReport {
    organizationId: string | undefined;
    receivedAt: number;
    snapshot: BrowserResourceReport;
}

/** What ObservabilityBrowserResources offers its takers. */
export interface ObservabilityBrowserResourcesContract
    extends Pick<
        ObservabilityBrowserResources,
        | 'resetBrowserResources'
        | 'recordBrowserResources'
        | 'readBrowserResources'
    > {}

@Injectable()
export class ObservabilityBrowserResources
    implements ObservabilityBrowserResourcesContract
{
    private reports = new WeakMap<ReportOwner, StoredReport>();

    resetBrowserResources(): void {
        this.reports = new WeakMap();
    }

    recordBrowserResources(
        owner: ReportOwner,
        snapshot: BrowserResourceReport | null
    ): void {
        if (!snapshot?.enabled) {
            this.reports.delete(owner);
            return;
        }
        this.reports.set(owner, {
            organizationId: owner.sender.getOrganizationId(),
            receivedAt: Date.now(),
            snapshot: structuredClone(snapshot)
        });
    }

    readBrowserResources(input: {
        owners: Iterable<ReportOwner>;
        organizationId: string | undefined;
        enabled: boolean;
        limit: number;
    }): SystemBrowserResourcesResponse {
        const result: SystemBrowserResourcesResponse = {
            enabled: input.enabled,
            collectedAt: Date.now(),
            total: 0,
            truncated: false,
            reports: []
        };
        if (!input.enabled) return result;
        for (const owner of input.owners) {
            if (owner.signal.aborted || !owner.isResumable) continue;
            const report = this.reports.get(owner);
            if (
                !report ||
                report.organizationId !== input.organizationId ||
                owner.sender.getOrganizationId() !== report.organizationId
            )
                continue;
            result.total++;
            if (result.reports.length < input.limit)
                result.reports.push({
                    connectionId: owner.connectionId,
                    receivedAt: report.receivedAt,
                    snapshot: structuredClone(report.snapshot)
                });
        }
        result.truncated = result.total > result.reports.length;
        return result;
    }
}
