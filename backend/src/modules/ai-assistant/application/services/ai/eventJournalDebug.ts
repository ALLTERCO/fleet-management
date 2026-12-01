import {Injectable} from '@nestjs/common';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {AI_ASSISTANT_METRIC} from '../../types/aiAssistantMetrics.types';
import {debugKey} from '../../utils/aiAssistantEventJournalDebug.util';

import type {
    DeviceJournalDebugInput,
    DeviceJournalDebugResult
} from '../../../public/types/aiAssistant.types';

// The "minute saved" event every EM meter sends once a minute per channel.
const ROUTINE_EM_RECORD_EVENT = /^Shelly\.Event\.em1?data:\d+\.data$/;
// Periodic Bluetooth sensor readings; button and rotate events stay real.
const ROUTINE_BLU_SENSOR_EVENT =
    /^Shelly\.Event\.bthomedevice:\d+\.sensor_update$/;

interface DebugRow {
    organization_id: string;
    device_id: string;
    expires_at: string | Date;
}

/** The per-device journal debug rule: which routine events are journaled. */
interface EventJournalDebugRule {
    shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs?: number
    ): boolean;
    setDeviceJournalDebug(
        input: DeviceJournalDebugInput
    ): Promise<DeviceJournalDebugResult>;
    refreshJournalDebug(): Promise<void>;
}

@Injectable()
export class EventJournalDebug implements EventJournalDebugRule {
    private readonly logger = getLogger('mcp-event-journal');

    // Debug only: per-message frames and Shelly.Presence (repeats the following Disconnect)
    private readonly routineDeviceEvents = new Set([
        'Shelly.Status',
        'Shelly.Message',
        'Shelly.PresenceTrack',
        'Shelly.Presence'
    ]);

    // Key "org\ndevice" -> expiry in ms. The database is the source of truth.
    private debugUntil = new Map<string, number>();
    // Sets made while a refresh runs, so its older read cannot undo them.
    private setSequence = 0;
    private readonly recentSets = new Map<
        string,
        {until: number | null; sequence: number}
    >();

    public shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs: number = Date.now()
    ): boolean {
        if (
            !this.routineDeviceEvents.has(eventType) &&
            !ROUTINE_EM_RECORD_EVENT.test(eventType) &&
            !ROUTINE_BLU_SENSOR_EVENT.test(eventType)
        ) {
            return true;
        }
        const until = this.debugUntil.get(debugKey(organizationId, deviceId));
        return until !== undefined && until > nowMs;
    }

    public async setDeviceJournalDebug(
        input: DeviceJournalDebugInput
    ): Promise<DeviceJournalDebugResult> {
        const result = await callMethod('fm.fn_event_journal_debug_set', {
            p_organization_id: input.organizationId,
            p_device_id: input.deviceId,
            p_minutes: input.minutes,
            p_user_id: input.userId ?? null
        });
        const value = result?.rows?.[0]?.expires_at as string | Date | null;
        const key = debugKey(input.organizationId, input.deviceId);
        const until = value ? new Date(value) : null;
        this.recentSets.set(key, {
            until: until ? until.getTime() : null,
            sequence: ++this.setSequence
        });
        if (until) this.debugUntil.set(key, until.getTime());
        else this.debugUntil.delete(key);
        return {until: until ? until.toISOString() : null};
    }

    public async refreshJournalDebug(): Promise<void> {
        const startSequence = this.setSequence;
        try {
            const rows = await queryRows<DebugRow>(
                'SELECT organization_id, device_id, expires_at FROM fm.fn_event_journal_debug_active()'
            );
            const next = new Map<string, number>();
            for (const row of rows) {
                next.set(
                    debugKey(row.organization_id, row.device_id),
                    new Date(row.expires_at).getTime()
                );
            }
            for (const [key, set] of this.recentSets) {
                if (set.sequence <= startSequence) {
                    this.recentSets.delete(key);
                } else if (set.until === null) {
                    next.delete(key);
                } else {
                    next.set(key, set.until);
                }
            }
            this.debugUntil = next;
        } catch (error) {
            incrementCounter(
                AI_ASSISTANT_METRIC.mcpEventJournalDebugRefreshErrors
            );
            this.logger.warn(
                'event journal debug refresh failed: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}
