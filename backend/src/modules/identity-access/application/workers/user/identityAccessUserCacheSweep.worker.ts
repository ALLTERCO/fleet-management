// One timer sweeps the four user and token caches; the app boot starts it at
// boot. .unref() so the interval never keeps the event loop alive.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {sweepUserCaches} from '../../services/user/cache';

/** Background work with a start and a stop, as the app boot drives it. */
export interface UserCacheSweepBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class UserCacheSweep implements UserCacheSweepBackgroundWork {
    private timer: ReturnType<typeof setInterval> | null = null;

    public start(): void {
        if (this.timer) return;
        this.timer = setInterval(
            sweepUserCaches,
            tuning.zitadel.userCacheSweepIntervalMs
        );
        this.timer.unref?.();
    }

    public stop(): void {
        if (!this.timer) return;
        clearInterval(this.timer);
        this.timer = null;
    }
}
