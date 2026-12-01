import type {
    ReportCoverageInterval,
    ReportMeasuredUsageCost
} from '@contracts/report';
import type {
    ExportArtifacts,
    ExportJobOwner,
    ExportManifest
} from '../../public/types/energy.exportJob.types';

export interface ExportJobSuccess extends ExportJobOwner {
    downloadUrl: string;
    bytes: number;
    htmlUrl?: string;
    artifacts?: ExportArtifacts;
    coverage?: ReportCoverageInterval;
    measuredUsageCost?: ReportMeasuredUsageCost;
    manifest?: ExportManifest;
}

export interface ExportJobFailure extends ExportJobOwner {
    error: string;
    errorCode?: number;
}
