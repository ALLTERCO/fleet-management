import * as emSyncPushBatch from '../../modules/energy/application/services/device/emSyncPushBatcher';

import type {DevicesPushBatch} from '../../modules/devices/public/ports/devices.pushBatch.port';

/** devices' push batch port over energy's push batcher; the batcher stays here. */
export class DevicesConnectionPushBatchAdapter implements DevicesPushBatch {
    public emSyncPushBatch<
        G extends {entries: ReadonlyArray<unknown>}
    >(options: {
        lingerMs: number;
        maxEntries: number;
        append: (groups: G[]) => Promise<boolean[]>;
    }): (group: G) => Promise<boolean> {
        const batcher = new emSyncPushBatch.EmSyncPushBatcher<G>(options);
        return (group) => batcher.add(group);
    }
}
