// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {RedisClients} from '../RedisClients';
import type {RedisPubSub} from '../RedisPubSub';
import type {NullPorts} from '../services/redisPorts.null.service';
import type {RedisServices} from '../services/redisServices.service';
import type {StreamHealthMonitor} from '../services/redisStreamHealthMonitor.service';

declare module '../services/ports/nullPorts.slot' {
    interface NullPortsSlot extends NullPorts {}
}

declare module '../services/ports/redisServices.slot' {
    interface RedisServicesSlot extends RedisServices {}
}

declare module '../services/ports/streamHealth.slot' {
    interface StreamHealthMonitorSlot extends StreamHealthMonitor {}
}

declare module '../services/ports/redisPubSub.slot' {
    interface RedisPubSubSlot extends RedisPubSub {}
}

declare module '../services/ports/redisClients.slot' {
    interface RedisClientsSlot extends RedisClients {}
}
