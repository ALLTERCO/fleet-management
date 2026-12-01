// Groups what is going on in one call; read-only; row fields are pinned to the API contract

import {AlertsNotificationsStatesFacade} from '@modules/alerts-notifications/public/facade/alertsNotifications.states.facade';
import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    optionalString,
    readAlerts,
    readDevices,
    rowsOf
} from '../../utils/ai/aiAssistantSituationRows.util';
import {isOffline, siteConcerns} from '../../utils/aiAssistantSituation.util';

import type {Concern} from '../../types/aiAssistantSituation.types';
import type {SituationAlert} from '../../types/aiAssistantSituationRows.types';

interface SituationReport {
    concerns: Concern[];
    checked: {devices: number; offline: number; openAlerts: number};
    /** True when there is genuinely nothing wrong, so an agent can say so. */
    quiet: boolean;
    /** Failed lookups are listed, since could not see alerts differs from no alerts */
    couldNotCheck?: string[];
}

type Executor = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;

const RANK: Record<Concern['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2
};

/** Reads what needs attention across the fleet right now. */
interface SituationReader {
    readSituation(
        execute: Executor,
        options?: {limit?: number}
    ): Promise<SituationReport>;
}

@Injectable()
export class Situation implements SituationReader {
    private readonly logger = getLogger('mcpSituation');

    public constructor(
        private readonly alertStates: AlertsNotificationsStatesFacade
    ) {}

    public async readSituation(
        execute: Executor,
        options: {limit?: number} = {}
    ): Promise<SituationReport> {
        const limit = options.limit ?? 500;
        const couldNotCheck: string[] = [];

        const [deviceRows, locationRows, alerts] = await Promise.all([
            this.tryRead(execute, 'device.List', {limit}, couldNotCheck),
            // Best effort. Without it the headline says "location 7", not "Store 12".
            this.tryRead(execute, 'location.List', {limit}, []),
            this.readOpenAlerts(execute, limit, couldNotCheck)
        ]);

        const devices = readDevices(deviceRows);
        const locationNames = new Map<number, string>();
        for (const row of locationRows) {
            const id = Number(row.id);
            const name = optionalString(row.name);
            if (Number.isFinite(id) && name) locationNames.set(id, name);
        }

        const offline = devices.filter(isOffline);
        const online = devices.filter((device) => !isOffline(device));
        const {concerns, accountedFor} = siteConcerns(
            offline,
            online,
            locationNames
        );

        // Whatever is offline for its own reasons.
        const scattered = offline.filter(
            (device) => !accountedFor.has(device.externalId)
        );
        if (scattered.length > 0) {
            concerns.push({
                kind: 'devices_offline',
                severity: scattered.length > 5 ? 'warning' : 'info',
                headline: `${scattered.length} device${scattered.length === 1 ? ' is' : 's are'} offline, in different places.`,
                evidence: scattered
                    .slice(0, 8)
                    .map((device) => device.name || device.externalId),
                deviceIds: scattered.map((device) => device.externalId)
            });
        }

        if (alerts.length > 0) {
            const critical = alerts.filter(
                (alert) => (alert.severity ?? '').toLowerCase() === 'critical'
            );
            concerns.push({
                kind: 'alerts_open',
                severity: critical.length > 0 ? 'critical' : 'warning',
                headline: `${alerts.length} open alert${alerts.length === 1 ? '' : 's'}${critical.length > 0 ? `, ${critical.length} critical` : ''}.`,
                evidence: alerts
                    .slice(0, 8)
                    .map(
                        (alert) =>
                            alert.title ||
                            alert.ruleKind ||
                            String(alert.id ?? '?')
                    ),
                deviceIds: alerts
                    .map((alert) => alert.subjectId ?? '')
                    .filter((id): id is string => Boolean(id))
            });
        }

        concerns.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

        return {
            concerns,
            checked: {
                devices: devices.length,
                offline: offline.length,
                openAlerts: alerts.length
            },
            // Explicit so an agent can say nothing needs attention; true only when it saw everything
            quiet: concerns.length === 0 && couldNotCheck.length === 0,
            ...(couldNotCheck.length > 0 ? {couldNotCheck} : {})
        };
    }

    // Records which lookup failed instead of an empty list; silence and emptiness must differ
    private async tryRead(
        execute: Executor,
        method: string,
        params: Record<string, unknown>,
        failures: string[]
    ): Promise<Record<string, unknown>[]> {
        try {
            return rowsOf(await execute(method, params));
        } catch (error) {
            this.logger.debug(
                'situation: %s unavailable: %s',
                method,
                error instanceof Error ? error.message : String(error)
            );
            if (!failures.includes(method)) failures.push(method);
            return [];
        }
    }

    // The API takes one state per call and has no open state; ask each actionable one, dedupe
    private async readOpenAlerts(
        execute: Executor,
        limit: number,
        failures: string[]
    ): Promise<SituationAlert[]> {
        const perState = await Promise.all(
            this.alertStates
                .statesNeedingAttention()
                .map((state) =>
                    this.tryRead(
                        execute,
                        'alert.Instance.List',
                        {limit, state},
                        failures
                    )
                )
        );
        const seen = new Set<number>();
        return readAlerts(perState.flat()).filter((alert) => {
            if (alert.id === undefined) return true;
            if (seen.has(alert.id)) return false;
            seen.add(alert.id);
            return true;
        });
    }
}
