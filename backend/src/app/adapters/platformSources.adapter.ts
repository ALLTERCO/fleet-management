import {Injectable, type OnModuleInit} from '@nestjs/common';

import {getCounts} from '../../modules/devices/application/services/device/deviceLoadLedger';
import {StatusOverflowStream} from '../../modules/devices/application/services/status/StatusOverflowStream';
import {ZitadelActionInboxMetrics} from '../../modules/identity-access/application/services/zitadelActions/inboxMetrics';
import {getAuthzRuntimeStatus} from '../../modules/identity-access/application/utils/authz';
import {registerMetricsSnapshotSource} from '../../platform/observability/utils/metricsSnapshotSources';
import {
    registerDegradedCheck,
    registerOverflowStreamSource,
    registerRuntimeStatusSource
} from '../../platform/shared/services/healthSources';

/** Fills platform's health and metrics hooks with unrefactored devices and identity-access code. */
@Injectable()
export class PlatformSourcesAdapter implements OnModuleInit {
    constructor(
        private readonly inboxMetrics: ZitadelActionInboxMetrics,
        private readonly statusOverflowStream: StatusOverflowStream
    ) {}

    public onModuleInit(): void {
        // Serving with devices the store knows about but memory does not is
        // degraded, not down: the probe stays 200 and ops still see the gap.
        registerDegradedCheck('deviceLoad', () => getCounts().gap > 0);
        registerOverflowStreamSource('status', () =>
            this.statusOverflowStream.getOverflowStream()
        );
        registerRuntimeStatusSource('authz', getAuthzRuntimeStatus);
        registerMetricsSnapshotSource('zitadelInbox', () =>
            this.inboxMetrics.getSnapshot()
        );
    }
}
