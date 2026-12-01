// What travels with a server event to its listeners, and the plugin contract
// that receives it. Out of the shared types so they need not import devices.

import type {json_rpc_event} from '../../../../platform/rpc/types';
import type {event_data_t} from '../../public/types/devices.eventData.types';

export interface FleetManagerPlugin extends ReturnType<typeof require> {
    load?(properties?: any): void;
    on?(event: json_rpc_event, eventData?: event_data_t): void;
    unload?(): void;
    addMetadata?(
        event: json_rpc_event,
        additional: event_data_t
    ): any | Promise<any>;
}
