import {Injectable} from '@nestjs/common';
import {
    asJsonbParam,
    callMethod,
    isDbMethodReady
} from '@platform/database/PostgresProvider';

import {
    DeviceConnectionFence,
    fenceArrays,
    fenceParams,
    readFencedWrite
} from '../../../application/services/deviceConnectionFence';

import type {DeviceSnapshotEntry} from '../../../public/types/deviceConnection.types';

/** What DeviceSnapshot offers its takers. */
interface DeviceSnapshotContract extends Pick<DeviceSnapshot, 'storeBatch'> {}

@Injectable()
export class DeviceSnapshot implements DeviceSnapshotContract {
    public constructor(
        private readonly connectionFence: DeviceConnectionFence
    ) {}

    async storeBatch(
        entries: ReadonlyArray<DeviceSnapshotEntry>,
        txId?: number
    ) {
        if (entries.length === 0) return {rows: []};
        if (!isDbMethodReady()) throw new Error('Database not ready');
        // Snapshots are device state: a stale connection's save is fenced.
        const result = await callMethod(
            'device.fn_add_batch_organization_fenced',
            {
                p_entries: asJsonbParam(
                    entries.map((entry) => ({
                        external_id: entry.externalId,
                        organization_id: entry.organizationId ?? null,
                        jdoc: entry.jdoc,
                        lease_id: entry.fence?.leaseId ?? null
                    }))
                ),
                ...fenceArrays(entries.map((entry) => entry.fence)),
                p_enforce: fenceParams().p_enforce
            },
            txId
        );
        this.connectionFence.settleFencedWrite(
            'snapshot',
            readFencedWrite(result?.rows?.[0])
        );
        return result;
    }
}
