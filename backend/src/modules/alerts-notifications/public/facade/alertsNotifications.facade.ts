// alerts-notifications' functions for other modules (TARGET 6.1): every method
// forwards to today's internal function; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {AlertEngine} from '../../application/services/AlertEngine';
import {
    emitResolvedAlerts,
    resolveOpenAlertsForDeletedDevice
} from '../../application/services/alert/deviceAlertClosure';
import {OutboxWorker} from '../../application/workers/delivery/OutboxWorker';

import type {ReportExportPayload} from '../../../energy/public/types/energy.reportExport.types';
import type {
    AlertSourceEvent,
    DeletedDeviceAlertsInput,
    ResolvedAlertRow
} from '../types/alertsNotifications.types';

/** What other modules take from alerts-notifications. */
@Injectable()
export class AlertsNotificationsFacade {
    public constructor(
        private readonly engine: AlertEngine,
        private readonly outboxWorker: OutboxWorker
    ) {}

    /** Closes the open alerts of a deleted device and returns the closed rows. */
    public resolveOpenAlertsForDeletedDevice(
        input: DeletedDeviceAlertsInput
    ): Promise<ResolvedAlertRow[]> {
        return resolveOpenAlertsForDeletedDevice(input);
    }

    /** Announces each closed alert to live listeners. */
    public emitResolvedAlerts(rows: readonly ResolvedAlertRow[]): void {
        emitResolvedAlerts(rows);
    }

    /** Hands one alert event to the alert engine. */
    public ingestEvent(event: AlertSourceEvent): Promise<void> {
        return this.engine.ingestEvent(event);
    }

    /** Queues one report export job on the outbox worker. */
    public enqueueReportExport(
        payload: ReportExportPayload,
        jobKey?: string
    ): Promise<void> {
        return this.outboxWorker.enqueueReportExport(payload, jobKey);
    }
}
