// Mobile composite endpoint helpers. Direct domain calls, no Commander.

import {DeviceConnectionWaitingRoomFacade} from '@modules/device-connection/public/facade/deviceConnection.waitingRoom.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {exec} from '@platform/rpc/services/Commander';

import type {Caller} from '@platform/rpc/Caller';

interface AlertInstanceCountRow {
    total_count?: number | string;
}

const EMPTY_DEVICES = {items: [] as unknown[], total: 0};
const EMPTY_WAITING_ROOM = {count: 0, pending: {}};
const EMPTY_ALERTS = {open: 0, critical: 0};

interface WaitingRoomReader {
    listUnifiedWaitingRoom: DeviceConnectionWaitingRoomFacade['listUnifiedWaitingRoom'];
}

// fn_alert_instance_list matches state literally and has no 'open' (it counted zero); 'active' = firing, unhandled.
const OPEN_ALERT_STATE = 'active';

/** Mobile launch and resume reads: each returns its empty shape for a caller without the permission or on a failed read. */
@Injectable()
export class MobileHelpers {
    public constructor(
        private readonly unified: DeviceConnectionWaitingRoomFacade
    ) {}

    canSeeDevices(sender: Caller): boolean {
        return sender.hasCrudPermission('devices', 'read');
    }

    canSeeWaitingRoom(sender: Caller): boolean {
        return sender.hasCrudPermission('waiting_room', 'read');
    }

    canSeeAlerts(sender: Caller): boolean {
        return sender.hasCrudPermission('alerts', 'read');
    }

    async readSlimDevices(
        sender: Caller,
        limit: number,
        filters?: Record<string, unknown>
    ): Promise<{items: unknown[]; total: number}> {
        if (!this.canSeeDevices(sender)) return EMPTY_DEVICES;
        try {
            const res = await exec(sender, 'device.list', {
                limit,
                offset: 0,
                ...(filters ? {filters} : {})
            });
            const items = Array.isArray(res?.items) ? res.items : [];
            const total = Number.isFinite(res?.total)
                ? res.total
                : items.length;
            return {items, total};
        } catch {
            return EMPTY_DEVICES;
        }
    }

    async readWaitingRoomState(
        sender: Caller,
        reader: WaitingRoomReader = this.unified
    ): Promise<{count: number; pending: Record<string, unknown>}> {
        if (!this.canSeeWaitingRoom(sender)) return EMPTY_WAITING_ROOM;
        const organizationId = sender.getOrganizationId();
        if (!organizationId) return EMPTY_WAITING_ROOM;
        try {
            const list = await reader.listUnifiedWaitingRoom({
                organizationId,
                state: 'open'
            });
            return {
                count: list.total,
                pending: Object.fromEntries(
                    list.items.map((item) => [item.entryId, item])
                )
            };
        } catch {
            return EMPTY_WAITING_ROOM;
        }
    }

    async readAlertCounts(
        sender: Caller
    ): Promise<{open: number; critical: number}> {
        if (!this.canSeeAlerts(sender)) return EMPTY_ALERTS;
        const orgId = sender.getOrganizationId();
        if (!orgId) return EMPTY_ALERTS;
        try {
            const [openRes, critRes] = await Promise.all([
                this.queryAlertCount(orgId, null),
                this.queryAlertCount(orgId, 'critical')
            ]);
            return {open: openRes, critical: critRes};
        } catch {
            return EMPTY_ALERTS;
        }
    }

    private async queryAlertCount(
        orgId: string,
        severity: string | null
    ): Promise<number> {
        const res = await callMethod('notifications.fn_alert_instance_list', {
            p_organization_id: orgId,
            p_state: OPEN_ALERT_STATE,
            p_severity: severity,
            p_rule_id: null,
            p_source_type: null,
            p_source_id: null,
            p_location_ids: null,
            p_group_ids: null,
            p_tag_ids: null,
            p_query: null,
            p_limit: 1,
            p_offset: 0
        });
        const row = res?.rows?.[0] as AlertInstanceCountRow | undefined;
        return Number(row?.total_count ?? 0);
    }

    async readUserPermissions(
        sender: Caller
    ): Promise<Record<string, unknown>> {
        try {
            const res = await exec(sender, 'user.getme', {});
            return (res ?? {}) as Record<string, unknown>;
        } catch {
            return {};
        }
    }
}
