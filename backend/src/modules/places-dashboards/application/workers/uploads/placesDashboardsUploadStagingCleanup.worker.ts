// Sweeps expired staging files then multer temp; .unref() so the timer never pins the loop
import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    sweepMulterTempFiles,
    UploadCleanup,
    uploadStagingCleanupIntervalMs
} from '../../services/uploads/uploadCleanup';

/** Background work with a start and a stop, as the app boot drives it. */
interface UploadStagingCleanupBackgroundWork {
    start(): void;
    stop(): Promise<void>;
}

@Injectable()
export class PlacesDashboardsUploadStagingCleanupWorker
    implements UploadStagingCleanupBackgroundWork
{
    private readonly logger = getLogger('uploadStagingCleanup');
    private cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    private lifecycleStarted = false;

    public constructor(private readonly uploadCleanup: UploadCleanup) {}

    public start(): void {
        if (this.lifecycleStarted) return;
        this.lifecycleStarted = true;
        this.schedule(0);
    }

    public async stop(): Promise<void> {
        this.lifecycleStarted = false;
        if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
        this.cleanupTimer = null;
        await this.uploadCleanup.settleUploadStagingCleanup();
    }

    private schedule(delayMs: number): void {
        if (!this.lifecycleStarted || this.cleanupTimer) return;
        this.cleanupTimer = setTimeout(() => {
            this.cleanupTimer = null;
            void this.uploadCleanup
                .runUploadStagingCleanupBatch()
                .then(async (result) => {
                    if (!result.more) {
                        await sweepMulterTempFiles().catch((err: unknown) => {
                            this.logger.warn(
                                'upload cleanup: multer temp sweep failed',
                                {
                                    err
                                }
                            );
                        });
                    }
                    this.schedule(
                        result.more ? 0 : uploadStagingCleanupIntervalMs()
                    );
                })
                .catch(() => {
                    this.schedule(uploadStagingCleanupIntervalMs());
                });
        }, delayMs);
        this.cleanupTimer.unref?.();
    }
}
