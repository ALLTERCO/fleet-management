import {Injectable} from '@nestjs/common';

import type {event_data_t} from '@modules/devices/public/types/devices.eventData.types';
import type {json_rpc_event} from '@platform/rpc/types';

interface PluginEventNotifier {
    hasMetadataHandlers(): boolean;
    sendForMetadata(
        event: json_rpc_event,
        eventData: event_data_t
    ): Promise<json_rpc_event>;
    notifyEvent(event: json_rpc_event, eventData?: event_data_t): void;
}

/** What PluginEventPort offers its takers. */
interface PluginEventPortContract
    extends Pick<
        PluginEventPort,
        | 'registerPluginEventNotifier'
        | 'hasPluginMetadataHandlers'
        | 'sendPluginMetadata'
        | 'notifyPluginEvent'
    > {}

@Injectable()
export class PluginEventPort implements PluginEventPortContract {
    private notifier: PluginEventNotifier | null = null;

    registerPluginEventNotifier(next: PluginEventNotifier): void {
        this.notifier = next;
    }

    hasPluginMetadataHandlers(): boolean {
        return this.notifier?.hasMetadataHandlers() ?? false;
    }

    async sendPluginMetadata(
        event: json_rpc_event,
        eventData: event_data_t
    ): Promise<json_rpc_event> {
        return (
            (await this.notifier?.sendForMetadata(event, eventData)) ?? event
        );
    }

    notifyPluginEvent(event: json_rpc_event, eventData?: event_data_t): void {
        this.notifier?.notifyEvent(event, eventData);
    }
}
