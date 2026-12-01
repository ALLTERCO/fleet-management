// Tenant-safe log lines about work the server does for a tenant: a fixed event
// name, a stable code and, when it is about one device, that device. Never
// error text, params or SQL; the detailed line stays platform-only.
//
// Leaf module on purpose, like rpcFailureLog.ts.

import {stableErrorCode} from '../../../rpc/utils/rpcCoreStableErrorCode.util';
import {writeTenantSafe} from '../logScope';

export type TenantLogEvent =
    | 'alert_sweep_failed'
    | 'alert_evaluation_failed'
    | 'alert_state_load_failed'
    | 'baseline_rebuild_failed'
    | 'device_access_recheck_failed'
    | 'device_message_failed'
    | 'outbox_task_failed';

export interface TenantEventLogger {
    error(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
}

export function logTenantEvent(
    logger: TenantEventLogger,
    level: 'error' | 'warn',
    tenantId: string | undefined,
    event: TenantLogEvent,
    err: unknown,
    deviceId?: string
): void {
    if (!tenantId) return;
    const code = stableErrorCode(err);
    writeTenantSafe(
        tenantId,
        () =>
            deviceId
                ? logger[level](
                      'event:[%s] code:[%s] device:[%s]',
                      event,
                      code,
                      deviceId
                  )
                : logger[level]('event:[%s] code:[%s]', event, code),
        deviceId
    );
}
