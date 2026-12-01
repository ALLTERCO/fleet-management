// Fills platform's audit port with audit's queue writers.
import {setAuditPort} from '@platform/shared/services/auditPort';

import {logRateLimitExceeded, logRpc} from './AuditLogger';

/** Connects platform's audit port to audit's RPC and rate-limit writers. */
export function connectPlatformAudit(): void {
    setAuditPort({
        logRpc: logRpc,
        logRateLimitExceeded: logRateLimitExceeded
    });
}
