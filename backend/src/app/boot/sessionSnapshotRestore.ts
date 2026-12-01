import {Injectable} from '@nestjs/common';

import * as Observability from '../../platform/observability/Observability';
import {getLogger} from '../../platform/shared/services/logging/logger';
import {tuning} from '../wiring/config.wiring';
import {PendingSubscriptionRestore} from '../wiring/web.wiring';
import {SessionSnapshotStore} from '../wiring/webPlatform.wiring';
import {ModuleLookup} from './appLookup';

@Injectable()
export class SessionSnapshotRestore {
    private readonly logger = getLogger();

    public constructor(private readonly app: ModuleLookup) {}

    /** Reads the snapshot the last process wrote at shutdown and re-arms the live sessions' filters from it. */
    public async restore(): Promise<void> {
        const {app} = this;
        if (!tuning.session.snapshotPath) return;
        const path = tuning.session.snapshotPath;
        const snap = app.get(SessionSnapshotStore).consumeSnapshot(path);
        if (!snap) return;
        const ageMs = Date.now() - snap.capturedAtMs;
        if (ageMs > tuning.session.snapshotTtlMs) {
            Observability.incrementCounter('session_snapshot_stale_skipped');
            this.logger.warn(
                'session snapshot stale (age=%dms ttl=%dms) — skipping restore',
                ageMs,
                tuning.session.snapshotTtlMs
            );
            return;
        }
        const seeds = snap.sessions.map((s) => ({
            userId: String(s.userId),
            connectionId: s.connectionId,
            eventTypes: s.eventTypes,
            deviceIds: s.deviceIds
        }));
        const restored = app
            .get(PendingSubscriptionRestore)
            .loadPendingFilters(seeds, tuning.session.snapshotTtlMs);
        Observability.setGauge(
            'session_snapshot_restored_sessions',
            snap.sessions.length
        );
        // loadPendingFilters already sets session_pending_filter_restore.
        this.logger.info(
            'session snapshot restored sessions=%d filters=%d capturedAt=%s',
            snap.sessions.length,
            restored,
            new Date(snap.capturedAtMs).toISOString()
        );
        if (restored > 0) {
            app.get(PendingSubscriptionRestore).startPendingFilterSweep(
                tuning.ws.pendingFilterSweepIntervalMs
            );
        }
    }
}
