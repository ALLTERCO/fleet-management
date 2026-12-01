// Keeps the journal debug list fresh without holding the event loop open.
import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {EventJournalDebug} from './eventJournalDebug';

const REFRESH_INTERVAL_MS = 15_000;

/** Background work with a start and a stop, as the app boot drives it. */
interface JournalDebugRefreshBackgroundWork {
    start(): void;
    stop(): Promise<void>;
}

@Injectable()
export class JournalDebugRefresh implements JournalDebugRefreshBackgroundWork {
    private readonly logger = getLogger('mcp-event-journal');
    private timer: ReturnType<typeof setInterval> | undefined;
    private activeRefresh: Promise<void> | undefined;

    public constructor(private readonly eventJournalDebug: EventJournalDebug) {}

    public start(): void {
        if (this.timer) return;
        this.refresh();
        this.timer = setInterval(() => this.refresh(), REFRESH_INTERVAL_MS);
        this.timer.unref?.();
    }

    public async stop(): Promise<void> {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = undefined;
        }
        if (this.activeRefresh) await this.activeRefresh;
    }

    private refresh(): void {
        this.schedule().catch((err) => {
            this.logger.warn('event journal debug refresh failed', {err});
        });
    }

    private schedule(): Promise<void> {
        if (this.activeRefresh) return this.activeRefresh;
        this.activeRefresh = this.eventJournalDebug
            .refreshJournalDebug()
            .finally(() => {
                this.activeRefresh = undefined;
            });
        return this.activeRefresh;
    }
}
