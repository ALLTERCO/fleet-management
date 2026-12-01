// device-connection's unified waiting-room list for other modules (TARGET 6.4): holds the one Nest Unified instance and keeps no state of its own.
import {Injectable} from '@nestjs/common';

import {Unified} from '../../application/services/WaitingRoom/unified';

/** The waiting-room list the mobile launch read takes. */
@Injectable()
export class DeviceConnectionWaitingRoomFacade {
    constructor(private readonly unified: Unified) {}

    /** Forwards to Unified.listUnifiedWaitingRoom. */
    public listUnifiedWaitingRoom(
        ...args: Parameters<Unified['listUnifiedWaitingRoom']>
    ): ReturnType<Unified['listUnifiedWaitingRoom']> {
        return this.unified.listUnifiedWaitingRoom(...args);
    }
}
