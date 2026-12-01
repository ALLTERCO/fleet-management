import path from 'node:path';
import {Worker} from 'node:worker_threads';

import {Injectable} from '@nestjs/common';
import {PLUGINS_FOLDER, tuning} from '@platform/config';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {pluginCaller} from '@platform/rpc/callerFactory';
import {
    exec,
    registerComponent,
    unregisterComponent
} from '@platform/rpc/services/Commander';
import {guardListener} from '@platform/shared/services/faultGuard';
import {getLogger} from '@platform/shared/services/logging/logger';

import {INTEGRATIONS_METRIC} from '../../types/integrationsMetrics.types';
import {isMethodAllowed} from '../../utils/plugins/rpcAllowlist.utils';
import {
    hasPluginWorkerCapacity,
    pluginWorkerResourceLimits
} from '../../utils/plugins/workerLimits.utils';
import {PluginGeneratedComponent} from '../component/pluginGeneratedComponent';
import {PluginMetadata} from './pluginMetadata';

import type {Caller} from '@platform/rpc/Caller';
import type {PluginData} from '@platform/rpc/types';

type PluginMethod = (params: unknown, sender: Caller) => Promise<unknown>;

/** The fields the command sender carries on top of the Caller contract. */
interface PluginCommandSenderFields {
    additional?: unknown;
    group?: string;
    permissions?: Iterable<string>;
}

type PluginCommandSender = Caller & PluginCommandSenderFields;

interface PendingCommand {
    resolve: (r?: unknown) => unknown;
    reject: (r?: unknown) => unknown;
    timer: ReturnType<typeof setTimeout>;
}

@Injectable()
export class Workers {
    private readonly logger = getLogger('PluginWorkers');
    private readonly pluginWorkers = new Map<string, Worker>();
    private readonly startingWorkers = new Set<string>();
    private readonly generatedComponentsByPlugin = new Map<
        string,
        Set<string>
    >();

    constructor(
        private readonly pluginMetadata: PluginMetadata,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.observabilityRecorder.registerModule('pluginWorkers', {
            stats: () => ({
                activeWorkers: this.getPluginWorkers().size
            }),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'integrations',
                upstreams: ['events', 'plugins'],
                label: 'Plugin Workers',
                description: 'Plugin worker thread pool',
                route: '/monitoring/services'
            }
        });
    }

    private unregisterGeneratedComponents(pluginName: string): void {
        const names = this.generatedComponentsByPlugin.get(pluginName);
        if (!names) return;
        for (const name of names) {
            unregisterComponent(name);
        }
        this.generatedComponentsByPlugin.delete(pluginName);
    }

    private isRpcAllowed(pluginData: PluginData, method: string): boolean {
        const configured =
            pluginData.info.config?.rpcAllowlist ??
            pluginData.info.config?.allowedRpcMethods;
        return isMethodAllowed(configured, method);
    }

    public createWorker(pluginData: PluginData) {
        const pluginName = pluginData.info.name;
        if (
            this.pluginWorkers.has(pluginName) ||
            this.startingWorkers.has(pluginName)
        ) {
            return;
        }
        if (
            !hasPluginWorkerCapacity(
                this.pluginWorkers.size,
                this.startingWorkers.size,
                tuning.plugin.maxWorkers
            )
        ) {
            this.observabilityRecorder.incrementCounter(
                INTEGRATIONS_METRIC.pluginWorkerLimitRejections
            );
            throw new Error(
                `Plugin worker limit reached (cap=${tuning.plugin.maxWorkers})`
            );
        }

        this.startingWorkers.add(pluginName);
        // Register plugin worker w/ events
        let worker: Worker;
        try {
            worker = new Worker(path.join(__dirname, 'worker.js'), {
                resourceLimits: pluginWorkerResourceLimits(tuning.plugin),
                workerData: {
                    ...pluginData,
                    pluginsFolder: path.resolve(PLUGINS_FOLDER)
                }
            });
        } catch (err) {
            this.startingWorkers.delete(pluginName);
            throw err;
        }

        let commandId = 0;
        const waiting: Map<number, PendingCommand> = new Map();
        const nextCommandId = () => {
            const maxIdsToTry = waiting.size + 2;
            for (let attempts = 0; attempts < maxIdsToTry; attempts++) {
                const currentCommandId = commandId;
                commandId =
                    commandId >= Number.MAX_SAFE_INTEGER ? 0 : commandId + 1;
                if (!waiting.has(currentCommandId)) {
                    return currentCommandId;
                }
            }

            throw new Error('No free plugin command IDs available');
        };
        const rejectAllWaiting = (reason: Error): void => {
            for (const [, entry] of waiting) {
                clearTimeout(entry.timer);
                entry.reject(reason);
            }
            waiting.clear();
        };
        worker.on('message', (args) => {
            // Async body wrapped in .catch: Node ignores a Promise returned from event emitter callbacks.
            void (async () => {
                const [method, ...params] = args;
                switch (method) {
                    case 'load':
                        this.startingWorkers.delete(pluginName);
                        this.pluginWorkers.set(pluginName, worker);
                        this.pluginMetadata.invalidateMetadataHandlersCache();
                        break;
                    case 'unload':
                        this.startingWorkers.delete(pluginName);
                        this.pluginWorkers.delete(pluginName);
                        this.unregisterGeneratedComponents(pluginName);
                        this.pluginMetadata.invalidateMetadataHandlersCache();
                        break;

                    case 'register_component': {
                        const [name, ...methods] = params;

                        const methodsMap: Map<string, PluginMethod> = new Map();
                        for (const method of methods) {
                            methodsMap.set(
                                method,
                                (params, sender) =>
                                    new Promise((resolve, reject) => {
                                        if (
                                            waiting.size >=
                                            tuning.plugin.commandQueueMax
                                        ) {
                                            this.observabilityRecorder.incrementCounter(
                                                INTEGRATIONS_METRIC.pluginCommandQueueFull
                                            );
                                            reject(
                                                new Error(
                                                    `Plugin command queue full for ${name}.${method} (cap=${tuning.plugin.commandQueueMax})`
                                                )
                                            );
                                            return;
                                        }
                                        const currentCommandId =
                                            nextCommandId();
                                        const commandSender =
                                            sender as PluginCommandSender;
                                        commandSender.additional = undefined; // not serializable
                                        const safeSender = {
                                            group: commandSender.group,
                                            permissions: Array.from(
                                                commandSender.permissions || []
                                            ) // convert Set to array
                                        };
                                        const timeoutMs =
                                            tuning.plugin.commandTimeoutMs;
                                        const timer = setTimeout(() => {
                                            if (
                                                !waiting.delete(
                                                    currentCommandId
                                                )
                                            )
                                                return;
                                            this.observabilityRecorder.incrementCounter(
                                                INTEGRATIONS_METRIC.pluginCommandTimeouts
                                            );
                                            reject(
                                                new Error(
                                                    `Plugin command ${name}.${method} timed out after ${timeoutMs}ms`
                                                )
                                            );
                                        }, timeoutMs);
                                        timer.unref?.();
                                        waiting.set(currentCommandId, {
                                            resolve,
                                            reject,
                                            timer
                                        });
                                        worker.postMessage([
                                            'command_called',
                                            currentCommandId,
                                            name,
                                            method,
                                            params,
                                            safeSender
                                        ]);
                                    })
                            );
                        }

                        const component = new PluginGeneratedComponent(
                            name,
                            methodsMap,
                            pluginName
                        );
                        registerComponent(component);
                        const registered =
                            this.generatedComponentsByPlugin.get(pluginName) ??
                            new Set<string>();
                        registered.add(name.toLowerCase());
                        this.generatedComponentsByPlugin.set(
                            pluginName,
                            registered
                        );
                        break;
                    }

                    case 'command_response': {
                        const [id, response_type, data] = params;
                        const entry = waiting.get(id);
                        if (!entry) break;
                        waiting.delete(id);
                        clearTimeout(entry.timer);
                        if (response_type === 'resolve') {
                            entry.resolve(data);
                        } else {
                            entry.reject(data);
                        }
                        break;
                    }

                    case 'call_commander': {
                        const [call_id, method, pass_params] = params;
                        try {
                            if (!this.isRpcAllowed(pluginData, method)) {
                                throw new Error(
                                    `Plugin ${pluginName} is not allowed to call ${method}`
                                );
                            }
                            const res = await exec(
                                pluginCaller(),
                                method,
                                pass_params
                            );
                            worker.postMessage([
                                'commander_response',
                                call_id,
                                'resolve',
                                res
                            ]);
                        } catch (err) {
                            worker.postMessage([
                                'commander_response',
                                call_id,
                                'reject',
                                err
                            ]);
                        }
                        break;
                    }
                    case 'add_metadata': {
                        const [metadata_id, metadata] = params;
                        this.pluginMetadata.addMetadataFromPlugin(
                            metadata_id,
                            metadata
                        );
                        break;
                    }
                }
            })().catch((err) => {
                this.logger.error(
                    'plugin worker message handler threw: %s',
                    err instanceof Error ? err.message : String(err)
                );
            });
        });

        worker.on('error', (err) => {
            this.startingWorkers.delete(pluginName);
            this.observabilityRecorder.incrementCounter(
                INTEGRATIONS_METRIC.pluginWorkerErrors
            );
            rejectAllWaiting(
                new Error(`Plugin worker error: ${err?.message || err}`)
            );
        });

        worker.on(
            'exit',
            guardListener('plugin-worker-exit', (code: number) => {
                this.startingWorkers.delete(pluginName);
                if (code !== 0)
                    this.observabilityRecorder.incrementCounter(
                        INTEGRATIONS_METRIC.pluginWorkerCrashes
                    );
                rejectAllWaiting(
                    new Error(`Plugin worker exited with code ${code}`)
                );
                this.pluginWorkers.delete(pluginName);
                this.unregisterGeneratedComponents(pluginName);
            })
        );

        // Send the load signal after the message handler is registered, or the worker may answer before we listen.
        worker.postMessage(['load']);
    }

    public getPluginWorkers() {
        return this.pluginWorkers;
    }

    public unloadPlugin(pluginName: string): void {
        this.unregisterGeneratedComponents(pluginName);
        this.startingWorkers.delete(pluginName);
        this.pluginWorkers.delete(pluginName);
    }

    /** Terminate all workers, bounded by timeoutMs (FM_PLUGIN_SHUTDOWN_TIMEOUT_MS). */
    public async terminateAll(
        timeoutMs: number = tuning.plugin.shutdownTimeoutMs
    ): Promise<void> {
        const workers = Array.from(this.pluginWorkers.values());
        if (workers.length === 0) return;
        this.logger.info(
            'Terminating %d plugin worker(s) with %dms grace',
            workers.length,
            timeoutMs
        );
        const perWorker = workers.map(async (worker) => {
            try {
                await Promise.race([
                    worker.terminate(),
                    new Promise<void>((resolve) =>
                        setTimeout(resolve, timeoutMs)
                    )
                ]);
            } catch (err) {
                this.logger.warn('Error terminating plugin worker', {err});
            }
        });
        await Promise.all(perWorker);
        this.pluginWorkers.clear();
        this.startingWorkers.clear();
    }
}
