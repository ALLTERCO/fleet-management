import {Injectable} from '@nestjs/common';

export interface ZitadelActionInboxSnapshot {
    queued: number;
    inProgress: number;
    oldestQueuedAgeSeconds: number;
    lastSuccessTimestampSeconds: number;
}

/** Reads and updates the Zitadel action inbox snapshot. */
export interface ZitadelActionInboxSnapshotStore {
    getSnapshot(): ZitadelActionInboxSnapshot;
    updateSnapshot(update: Partial<ZitadelActionInboxSnapshot>): void;
}

/** The Zitadel action inbox snapshot the worker updates and the metrics source reads. */
@Injectable()
export class ZitadelActionInboxMetrics
    implements ZitadelActionInboxSnapshotStore
{
    private snapshot: ZitadelActionInboxSnapshot = {
        queued: 0,
        inProgress: 0,
        oldestQueuedAgeSeconds: 0,
        lastSuccessTimestampSeconds: 0
    };

    public getSnapshot(): ZitadelActionInboxSnapshot {
        return {...this.snapshot};
    }

    public updateSnapshot(update: Partial<ZitadelActionInboxSnapshot>): void {
        this.snapshot = {...this.snapshot, ...update};
    }
}
