// Drains the Redis audit buffer to Postgres on a timer, on one leader; unref'd
import {Injectable} from '@nestjs/common';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {DeviceConnectionIngressAuditFlushService} from '../../services/deviceIngress/deviceConnectionIngressAuditFlush.service';

// Only the leader drains so instances do not all hit Redis/Postgres each tick
const LEADER_NAME = 'ingress-audit-flush';
// Frequent enough that rows land promptly; an idle tick is one empty Redis read.
const FLUSH_INTERVAL_MS = 500;

/** Background work with a start and a stop, as the app boot drives it. */
interface IngressAuditFlusherBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class IngressAuditFlusher implements IngressAuditFlusherBackgroundWork {
    private readonly logger = getLogger('ingress-audit-flush');
    private timer: NodeJS.Timeout | null = null;
    // A slow flush must not overlap the next tick's flush.
    private flushing = false;

    public constructor(
        private readonly flushService: DeviceConnectionIngressAuditFlushService,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        if (this.timer) return;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            if (!this.leaderGate.isLeader(LEADER_NAME)) return;
            void this.tick().catch((err) =>
                this.logger.error('ingress-audit flush tick failed', {err})
            );
        }, FLUSH_INTERVAL_MS);
        this.timer.unref?.();
    }

    public stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    private async tick(): Promise<void> {
        if (this.flushing) return;
        this.flushing = true;
        try {
            await this.flushService.flushIngressAudit();
        } finally {
            this.flushing = false;
        }
    }
}
