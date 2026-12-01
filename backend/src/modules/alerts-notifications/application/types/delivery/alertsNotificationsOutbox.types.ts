/**
 * Job payloads and handler types of the delivery outbox (OutboxWorker).
 */

import type {ReportExportPayload} from '../../../../energy/public/types/energy.reportExport.types';
import type {DeliveryPayload} from './types';

export interface DeliverySendPayload {
    deliveryJobId: number;
    /** Pre-built human-facing message. Worker never re-derives it. */
    message: DeliveryPayload;
}

// A succeeded delivery whose terminal-state write failed. Durable job that
// retries the record-write so the reclaim cron can't mis-mark it failed.
export interface DeliveryRecordReconcilePayload {
    deliveryJobId: number;
    organizationId: string;
    endpointId: number;
    httpStatus?: number | null;
    providerCode?: string | null;
}

/** Scheduled motion-clear task. AlertEngine passes the callback inline. */
export type MotionClearHandler = (params: {
    organizationId: string;
    ruleId: number;
    fingerprint: string;
}) => Promise<void>;

export interface MotionClearPayload {
    organizationId: string;
    ruleId: number;
    fingerprint: string;
}

// Deferred device_offline fire (rule.config.offlineForSec window).
export interface OfflineFirePayload {
    organizationId: string;
    ruleId: number;
    deviceId: number;
}

export interface LegacyOfflineFirePayload {
    organizationId: string;
    ruleId: number;
    shellyID: string;
}

export type OfflineFireTaskPayload =
    | OfflineFirePayload
    | LegacyOfflineFirePayload;
export type OfflineFireHandler = (
    params: OfflineFireTaskPayload
) => Promise<void>;

export interface StateHoldPayload {
    organizationId: string;
    ruleId: number;
    deviceId: number;
    component: string;
    field: string;
    fingerprintV2?: string;
    equals?: boolean | string | number;
    // How many times the fire was deferred because the device wasn't back yet
    // (e.g. right after a restart). Bounds the reschedule so it can't loop.
    attempt?: number;
}
export interface LegacyStateHoldPayload
    extends Omit<StateHoldPayload, 'deviceId'> {
    shellyID: string;
}
export type StateHoldTaskPayload = StateHoldPayload | LegacyStateHoldPayload;
export type StateHoldHandler = (p: StateHoldTaskPayload) => Promise<void>;

export interface DeliveryGroupFlushPayload {
    groupId: number;
}

export interface DeliveryEscalationStagePayload {
    organizationId: string;
    alertId: number;
    ruleId: number;
    stageId: string;
    stage: unknown;
}

/** Flush handler lives in AlertEngine (has the DeliveryPayload builder). */
export type GroupFlushHandler = (groupId: number) => Promise<void>;

export type EscalationStageHandler = (
    payload: DeliveryEscalationStagePayload
) => Promise<void>;

export type DigestFlushHandler = () => Promise<void>;

// Runs a queued raw report export. Scope is resolved before the job is queued,
// so the handler needs no CommandSender and survives a worker restart.
export type ReportExportHandler = (
    payload: ReportExportPayload
) => Promise<void>;
