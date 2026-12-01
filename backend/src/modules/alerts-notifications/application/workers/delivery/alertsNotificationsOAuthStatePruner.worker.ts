// Periodic prune of expired oauth consent states — started by the app boot,
// stopped on graceful shutdown. Runs on one leader; .unref() so the
// interval never keeps the event loop alive on exit.
import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {pruneExpiredStates} from '../../services/delivery/oauthConsent';

const PRUNE_LEADER_NAME = 'oauth-state-pruner';

/** Background work with a start and a stop, as the app boot drives it. */
export interface OAuthStatePrunerBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class OAuthStatePruner implements OAuthStatePrunerBackgroundWork {
    private readonly logger = getLogger('oauthConsent');
    private timer: NodeJS.Timeout | null = null;

    public constructor(private readonly leaderGate: LeaderGate) {}

    public start(): void {
        if (this.timer) return;
        const intervalMs = envInt(
            'FM_OAUTH_STATE_PRUNE_INTERVAL_MS',
            5 * 60_000,
            60_000
        );
        void this.leaderGate.startLeaderGate(PRUNE_LEADER_NAME);
        this.timer = setInterval(() => {
            if (!this.leaderGate.isLeader(PRUNE_LEADER_NAME)) return;
            pruneExpiredStates(this.logger).catch((err) => {
                this.logger.warn(
                    'oauth prune timer: %s',
                    err instanceof Error ? err.message : String(err)
                );
            });
        }, intervalMs);
        this.timer.unref();
        this.logger.info(
            'oauth state pruner started — %d ms interval',
            intervalMs
        );
    }

    public stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
