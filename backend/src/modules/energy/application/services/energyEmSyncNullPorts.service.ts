import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {EmSyncDownload, EmSyncDownloadsPort} from '@platform/redis/ports';

/** What EmSyncNullPorts offers its takers. */
interface EmSyncNullPortsContract
    extends Pick<EmSyncNullPorts, 'nullEmSyncDownloads'> {}

@Injectable()
export class EmSyncNullPorts implements EmSyncNullPortsContract {
    // Without Redis one process syncs every meter, so its memory is the whole list.
    private readonly nullDownloads = new Map<number, EmSyncDownload>();
    readonly nullEmSyncDownloads: EmSyncDownloadsPort = {
        set: async (deviceId, download) => {
            this.nullDownloads.set(deviceId, download);
        },
        drop: async (deviceId) => {
            this.nullDownloads.delete(deviceId);
        },
        readAll: async () => {
            return new Map(this.nullDownloads);
        }
    };

    constructor(parts: NullPortParts) {
        parts.register({
            nullEmSyncDownloads: this.nullEmSyncDownloads
        });
    }
}
