import {Injectable} from '@nestjs/common';

import {tuning} from '../../config';
import {getSharedRedis} from '../RedisClients';
import {RedisStream} from '../RedisStream';

/** What RedisIngestLanes offers its takers. */
export interface RedisIngestLanesContract
    extends Pick<RedisIngestLanes, 'get' | 'clear'> {}

/** The device-ingest streams, one per lane, built on first use. */
@Injectable()
export class RedisIngestLanes implements RedisIngestLanesContract {
    private readonly lanes = new Map<number, RedisStream>();

    public get(index: number): RedisStream {
        let stream = this.lanes.get(index);
        if (!stream) {
            const {cmd} = getSharedRedis();
            const key = `${tuning.ingest.streamPrefix}:${index}`;
            stream = new RedisStream(cmd, key, {
                maxPendingWrites: tuning.redis.writeMaxPendingCommands
            });
            this.lanes.set(index, stream);
        }
        return stream;
    }

    public clear(): void {
        this.lanes.clear();
    }
}
