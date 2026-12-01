import * as fs from 'node:fs';
import path from 'node:path';
import {isMainThread, parentPort, workerData} from 'node:worker_threads';

import {tuning} from '../../../../../platform/config';
import {unhandledError} from '../../utils/integrationsWorker.util';
import {settlePluginCallResponse} from '../../utils/integrationsWorkerResponses.util';
import {validateIpcFrame} from '../../utils/plugins/ipcFrame.utils';

import type {MessagePort} from 'node:worker_threads';
import type {FleetManagerPlugin} from '@modules/devices/public/types/devices.device.types';
import type {event_data_t} from '@modules/devices/public/types/devices.eventData.types';
import type {json_rpc_event, PluginData} from '@platform/rpc/types';

if (isMainThread) {
    console.warn('Somehow the plugin worker is in the main thread');
    process.exit(-1);
}

process.on('uncaughtException', unhandledError);
process.on('unhandledRejection', unhandledError);

interface define_component_t {
    name: string;
    methods: Map<
        string,
        (params: unknown, sender: unknown) => Promise<unknown>
    >;
}

type PluginWorkerData = PluginData & {pluginsFolder?: string};

type PendingCall = {
    resolve: (r?: unknown) => unknown;
    reject: (r?: unknown) => unknown;
};

class PluginWorkerRuntime {
    private loadedPlugin: FleetManagerPlugin | undefined;

    private waitingId = 0;

    private readonly waiting = new Map<number, PendingCall>();

    private readonly components = new Map<string, define_component_t>();

    public constructor(
        private readonly port: MessagePort,
        private readonly pluginData: PluginWorkerData
    ) {}

    // A message before `load` throws, as before the class.
    private get plugin(): FleetManagerPlugin {
        if (this.loadedPlugin === undefined) {
            throw new TypeError('plugin is not loaded');
        }
        return this.loadedPlugin;
    }

    public start(): void {
        this.port.on('message', async (args) => {
            await this.onMessage(args);
        });
    }

    private call = (method: string, params?: unknown): Promise<unknown> => {
        this.port.postMessage([
            'call_commander',
            this.waitingId,
            method,
            params
        ]);
        return new Promise((resolve, reject) => {
            this.waiting.set(this.waitingId, {resolve, reject});
            this.waitingId = this.waitingId + 1;
        });
    };

    private defineComponent = (component: define_component_t): void => {
        this.port.postMessage([
            'register_component',
            component.name,
            ...Array.from(component.methods.keys())
        ]);
        this.components.set(component.name, component);
    };

    private async commandCalled(others: unknown[]): Promise<void> {
        const [id, command, method, params, sender] = others as [
            number,
            string,
            string,
            unknown,
            unknown
        ];
        const component = this.components.get(command);
        if (component?.methods.has(method)) {
            const methodCb = component.methods.get(method)!;
            try {
                const res = await methodCb(params, sender);
                this.port.postMessage(['command_response', id, 'resolve', res]);
            } catch (err) {
                this.port.postMessage(['command_response', id, 'reject', err]);
            }
            return;
        }
        this.port.postMessage([
            'command_response',
            id,
            'reject',
            {error: 'not found'}
        ]);
    }

    private commanderResponse(others: unknown[]): void {
        const [id, response_type, data] = others as [number, unknown, unknown];
        settlePluginCallResponse(this.waiting, id, response_type, data);
    }

    private async addMetadata(
        event: json_rpc_event,
        additional: event_data_t,
        id: number
    ): Promise<void> {
        if (typeof this.plugin.addMetadata === 'function') {
            const response = await this.plugin.addMetadata(event, additional);
            this.port.postMessage(['add_metadata', id, response]);
        }
    }

    private loadPlugin(): void {
        const {pluginData} = this;
        const additionalNodeModulesPath = path.join(
            pluginData.location,
            'node_modules'
        );
        if (fs.existsSync(additionalNodeModulesPath)) {
            module.paths.push(additionalNodeModulesPath);
        }

        const resolvedLocation = path.resolve(pluginData.location);
        if (!pluginData.pluginsFolder) {
            this.port.postMessage(['load_error', 'pluginsFolder not provided']);
            return;
        }
        const resolvedPlugins = path.resolve(pluginData.pluginsFolder);
        if (
            !resolvedLocation.startsWith(resolvedPlugins + path.sep) &&
            resolvedLocation !== resolvedPlugins
        ) {
            this.port.postMessage([
                'load_error',
                `Plugin location outside plugins folder: ${resolvedLocation}`
            ]);
            return;
        }
        const plugin = require(resolvedLocation) as FleetManagerPlugin;
        this.loadedPlugin = plugin;

        if (typeof plugin.load === 'function') {
            plugin.load({
                call: this.call,
                defineComponent: this.defineComponent
            });
        }

        this.port.postMessage(['load']);
    }

    private async onMessage(args: unknown): Promise<void> {
        const v = validateIpcFrame(args, tuning.plugin.ipcMaxBytes);
        if (!v.ok) {
            if (typeof v.idForReject === 'number') {
                this.port.postMessage([
                    'command_response',
                    v.idForReject,
                    'reject',
                    {reason: v.reason}
                ]);
            }
            console.warn('plugin worker rejected ipc frame: %s', v.reason);
            return;
        }
        const {method, others} = v;
        switch (method) {
            case 'load':
                this.loadPlugin();
                break;
            case 'unload':
                if (typeof this.plugin.unload === 'function') {
                    this.plugin.unload();
                }
                this.port.postMessage(['unload']);
                break;
            case 'on':
                if (typeof this.plugin.on === 'function') {
                    this.plugin.on(
                        others[0] as json_rpc_event,
                        others[1] as event_data_t
                    );
                }
                break;
            case 'add_metadata':
                void this.addMetadata(
                    others[0] as json_rpc_event,
                    others[1] as event_data_t,
                    others[2] as number
                );
                break;
            case 'command_called':
                void this.commandCalled(others);
                break;
            case 'commander_response':
                this.commanderResponse(others);
                break;
        }
    }
}

if (parentPort) {
    new PluginWorkerRuntime(parentPort, workerData).start();
}
