import type {ReportGenerateEnergyParams} from '../../../../../types/api/report';

// SSOT precedence rule for the peak-device list: explicit param wins, else the
// dashboard's stored selection, else null (= all devices). Pure over its
// dashboard reader so the rule is testable without a DB.
export async function peakDeviceSource(
    params: Pick<ReportGenerateEnergyParams, 'peak_device_ids' | 'dashboardId'>,
    readDashboard: (dashboardId: number) => Promise<string[] | null>
): Promise<string[] | null> {
    if (params.peak_device_ids) return params.peak_device_ids;
    if (typeof params.dashboardId !== 'number') return null;
    return readDashboard(params.dashboardId);
}
