// Back-compat shim. Append delegates through the deviceIngest port;
// lane helpers re-export from the shared registry (used by the
// Redis-only drainer).

import {
    getLane,
    laneCount,
    resetLaneRegistryForTests
} from '../../../../../platform/redis/ports.shared';
import {deviceIngest} from '../../../../../platform/redis/services/redisServices.service';

export const appendDeviceFrame = (
    shellyID: string,
    fields: Record<string, string>
) => deviceIngest.appendFrame(shellyID, fields);

export {getLane, laneCount};

export const resetForTests = resetLaneRegistryForTests;
