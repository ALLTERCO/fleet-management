// Filters reset-audit rows the sender cannot read so cross-org callers cannot snoop

import {type DbResult, rawCall} from '@platform/database/PostgresProvider';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    filterRowsByDeviceAccess,
    senderCanAccessDevice
} from './deviceAccessFilter';

import type {
    EnergyGetResetAuditParams,
    EnergyGetResetAuditResponse,
    EnergyResetAuditRow
} from '@contracts/energy';
import type {DeviceAccessSender} from '../../types/energyDeviceAccessFilter.types';
import type {ResetAuditFetcher} from '../../types/energyResetAuditHandler.types';

export const productionFetcher: ResetAuditFetcher = async (params) => {
    const result = await rawCall('device_em.fn_get_reset_audit', {
        p_window_days: params.windowDays ?? null,
        p_device: params.deviceId ?? null
    });
    return mapRows(result);
};

export async function handleGetResetAudit(
    params: EnergyGetResetAuditParams,
    fetch: ResetAuditFetcher,
    sender: DeviceAccessSender
): Promise<EnergyGetResetAuditResponse> {
    if (params.deviceId !== undefined) {
        const allowed = await senderCanAccessDevice(params.deviceId, sender);
        if (!allowed) throw new DomainError('PermissionDenied');
    }
    const rows = await fetch(params);
    const items = await filterRowsByDeviceAccess(rows, sender);
    return {items};
}

function mapRows(result: unknown): EnergyResetAuditRow[] {
    const rows = (result as DbResult)?.rows ?? [];
    return rows.map((r) => ({
        deviceId: r.device as number,
        channel: r.channel as number,
        tag: r.tag as string,
        resetCount: r.reset_count as number,
        lastResetAt: r.last_reset_ts ? String(r.last_reset_ts) : null,
        lastSeenAt: r.last_seen_ts ? String(r.last_seen_ts) : null
    }));
}
