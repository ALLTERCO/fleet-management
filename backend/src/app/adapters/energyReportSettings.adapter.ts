import {EnergyReportSettings} from '../../modules/energy/public/ports/energy.reportSettings.port';
import * as reportRetention from '../../modules/reports/application/services/report/reportRetention';

import type {ReportsFacade} from '../../modules/reports/public/facade/reports.facade';

/** energy's report-settings port over reports' facade, taken from Nest when first used. */
export class EnergyReportSettingsAdapter implements EnergyReportSettings {
    public constructor(
        private readonly reports: () => Promise<ReportsFacade>
    ) {}

    public async reportTimezoneFor(
        orgId: string,
        paramTimezone: string | undefined
    ): Promise<string> {
        const reports = await this.reports();
        return reports.reportTimezoneFor(orgId, paramTimezone);
    }

    public reportArtifactExpiresAt(nowMs?: number): string {
        return reportRetention.reportArtifactExpiresAt(nowMs);
    }

    public reportArtifactTtlSec(): number {
        return reportRetention.reportArtifactTtlSec();
    }
}
