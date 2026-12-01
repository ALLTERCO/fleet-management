import {Injectable} from '@nestjs/common';

import {PluginEventPort} from './pluginEventPort';
import {PluginLoader} from './pluginLoader';
import {PluginMetadata} from './pluginMetadata';
import {Workers} from './workers';

import type {event_data_t} from '@modules/devices/public/types/devices.eventData.types';
import type {json_rpc_event} from '@platform/rpc/types';

@Injectable()
export class PluginNotifier {
    private readonly METADATA_TIMEOUT_MS = 10_000;

    constructor(
        private readonly workers: Workers,
        private readonly loader: PluginLoader,
        private readonly pluginMetadata: PluginMetadata,
        eventPort: PluginEventPort
    ) {
        eventPort.registerPluginEventNotifier({
            hasMetadataHandlers: () => this.hasMetadataHandlers(),
            sendForMetadata: (event, eventData) =>
                this.sendForMetadata(event, eventData),
            notifyEvent: (event, eventData) =>
                this.notifyEvent(event, eventData)
        });
    }

    public async sendForMetadata(
        event: json_rpc_event,
        eventData: event_data_t
    ) {
        const metadataPromises: Promise<unknown>[] = [];

        for (const [name, worker] of this.workers
            .getPluginWorkers()
            .entries()) {
            const config = this.loader.getPluginData().get(name);
            if (config === undefined) continue;
            const metadata = config.info.config?.metadata;
            if (
                metadata !== undefined &&
                typeof metadata === 'boolean' &&
                metadata
            ) {
                metadataPromises.push(
                    (async () => {
                        const currentID = this.pluginMetadata.nextMetadataId();
                        const sendData = {
                            ...eventData,
                            device: eventData.device?.toJSON()
                        };

                        return await new Promise((resolve) => {
                            const timer = setTimeout(() => {
                                this.pluginMetadata.stopWaitingForMetadata(
                                    currentID
                                );
                                resolve(null);
                            }, this.METADATA_TIMEOUT_MS);

                            this.pluginMetadata.waitForMetadata(currentID, {
                                resolve: (val) => {
                                    clearTimeout(timer);
                                    resolve(val);
                                },
                                reject: () => {
                                    clearTimeout(timer);
                                    resolve(null);
                                }
                            });

                            worker.postMessage([
                                'add_metadata',
                                event,
                                sendData,
                                currentID
                            ]);
                        });
                    })()
                );
            }
        }

        const responses = await Promise.all(metadataPromises);
        for (const response of responses) {
            if (!response) continue;
            event.params.metadata = {
                ...event.params.metadata,
                ...response
            };
        }

        return event;
    }

    public hasMetadataHandlers(): boolean {
        const cached = this.pluginMetadata.cachedHasMetadataHandlers();
        if (cached !== null) return cached;
        for (const [name] of this.workers.getPluginWorkers().entries()) {
            const config = this.loader.getPluginData().get(name);
            if (config?.info.config?.metadata === true) {
                this.pluginMetadata.cacheHasMetadataHandlers(true);
                return true;
            }
        }
        this.pluginMetadata.cacheHasMetadataHandlers(false);
        return false;
    }

    public notifyEvent(event: json_rpc_event, eventData?: event_data_t) {
        const safeData = eventData
            ? {...eventData, device: eventData.device?.toJSON()}
            : eventData;
        for (const pluginWorker of this.workers.getPluginWorkers().values()) {
            pluginWorker.postMessage(['on', event, safeData]);
        }
    }
}
