import child_process from 'node:child_process';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import path from 'node:path';
import util from 'node:util';

import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {PlacesDashboardsFrontendFacade} from '@modules/places-dashboards/public/facade/placesDashboards.frontend.facade';
import {Injectable} from '@nestjs/common';
import {configRc, PLUGINS_FOLDER} from '@platform/config';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    registerComponent,
    unregisterComponent
} from '@platform/rpc/services/Commander';
import {
    configureLogging,
    getLogger
} from '@platform/shared/services/logging/logger';

import {INTEGRATIONS_METRIC} from '../../types/integrationsMetrics.types';
import {
    pluginsToAdd,
    pluginsToRemove
} from '../../utils/plugins/pluginDiff.utils';
import {PluginComponent} from '../component/pluginComponent';
import {DirectoryScanner} from './directoryScanner';
import {FrontendHandler} from './frontendHandler';
import {Workers} from './workers';

import type {PluginData} from '@platform/rpc/types';

// Env allowlist for `npm install`: scripts never see FM_*/ZITADEL_* secrets; npm's PATH/HOME/proxy pass.
const NPM_ENV_ALLOW = [
    'PATH',
    'HOME',
    'USER',
    'SHELL',
    'LANG',
    'LC_ALL',
    'NODE_PATH',
    'TMP',
    'TMPDIR',
    'TEMP'
];

interface PluginSetupResult {
    loaded: string[];
    failed: Array<{name: string; error: string}>;
}

@Injectable()
export class PluginLoader {
    private static readonly FRONTEND_SOURCE = path.join(
        __dirname,
        '../../../../../../../frontend'
    );

    private static readonly HAS_NPM =
        fs.existsSync('/usr/local/bin/npm') || fs.existsSync('/usr/bin/npm');

    private static readonly exec = util.promisify(child_process.exec);

    private readonly logger: ReturnType<typeof getLogger>;
    private readonly pluginDataMap = new Map<string, PluginData>();
    private readonly failedPlugins = new Map<string, string>();
    private syncWorking = false;
    private syncQueued = false;
    private watcher: fs.FSWatcher | null = null;

    constructor(
        private readonly workers: Workers,
        private readonly frontendHandler: FrontendHandler,
        private readonly frontend: PlacesDashboardsFrontendFacade,
        private readonly identityAccess: IdentityAccessFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        configureLogging(configRc.logger);
        this.logger = getLogger('Plugin Loader');
        this.observabilityRecorder.registerModule('plugins', {
            stats: () => ({
                loadedPlugins: this.getPluginData().size,
                failedPlugins: this.getFailedPlugins().size
            }),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'integrations',
                upstreams: ['events'],
                label: 'Plugins',
                description: 'Plugin loader registry',
                route: '/monitoring/services'
            }
        });
    }

    private async sync(): Promise<PluginSetupResult> {
        const {add, remove, existingByName} = await this.diffDisk();
        const failedThisRun: Array<{name: string; error: string}> = [];
        for (const name of add) {
            const found = existingByName.get(name);
            if (!found) continue;
            try {
                await this.addPlugin(found);
                this.failedPlugins.delete(name);
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.logger.error('Plugin %s failed to load: %s', name, msg);
                this.observabilityRecorder.incrementCounter(
                    INTEGRATIONS_METRIC.pluginInitFailuresTotal
                );
                this.failedPlugins.set(name, msg);
                failedThisRun.push({name, error: msg});
            }
        }
        for (const name of remove) {
            await this.removePlugin(name);
        }
        if (add.length > 0 || remove.length > 0) {
            this.rebuildFrontendIfPossible();
        }
        return {
            loaded: Array.from(this.pluginDataMap.keys()),
            failed: failedThisRun
        };
    }

    private async diffDisk(): Promise<{
        add: string[];
        remove: string[];
        existingByName: Map<
            string,
            Awaited<ReturnType<typeof DirectoryScanner.scanPluginsDir>>[number]
        >;
    }> {
        const loadedNames = Array.from(this.pluginDataMap.values()).map(
            (d) => d.info.name
        );
        const existing = await DirectoryScanner.scanPluginsDir(loadedNames);
        const newNames = existing.map((i) => i.pluginInfo.name);
        const existingByName = new Map(
            existing.map((p) => [p.pluginInfo.name, p])
        );
        return {
            add: pluginsToAdd(newNames, loadedNames),
            remove: pluginsToRemove(newNames, loadedNames),
            existingByName
        };
    }

    private async addPlugin(
        p: Awaited<ReturnType<typeof DirectoryScanner.scanPluginsDir>>[number]
    ): Promise<void> {
        const name = p.pluginInfo.name;
        this.pluginDataMap.set(name, {
            location: p.pluginFolder,
            info: p.pluginInfo
        });
        const component = new PluginComponent(name, this, this.identityAccess);
        registerComponent(component);
        const config = component.getConfig();

        // Skip in Docker — deps are pre-installed at build time.
        if (PluginLoader.HAS_NPM) {
            const {stdout, stderr} = await PluginLoader.exec(
                'npm install --ignore-scripts',
                {
                    cwd: p.pluginFolder,
                    env: PluginLoader.safeNpmEnv()
                }
            );
            this.logger.mark('plugin npm i stdout:', stdout);
            this.logger.mark('plugin npm i stderr:', stderr);
        }

        if (config.enable === true) {
            await this.enablePlugin(name);
        }
    }

    private async removePlugin(name: string): Promise<void> {
        unregisterComponent(name);
        await this.disablePlugin(name);
        this.pluginDataMap.delete(name);
    }

    // In Docker the frontend is pre-built — no source tree to rebuild from.
    private rebuildFrontendIfPossible(): void {
        if (!fs.existsSync(PluginLoader.FRONTEND_SOURCE)) return;
        this.frontend.rebuild().catch((err) => {
            this.logger.error('Failed to rebuild frontend during sync', {err});
        });
    }

    public listPlugins() {
        return Object.fromEntries(this.pluginDataMap.entries());
    }

    public async enablePlugin(name: string, buildFrontend = true) {
        this.logger.mark('starting enablePlugin for', name);
        if (!this.pluginDataMap.has(name)) {
            return false;
        }
        const pluginData = this.pluginDataMap.get(name)!;
        const menuItems = pluginData.info.config?.menuItems;
        if (menuItems) {
            await this.frontendHandler.addMenuItems(menuItems);
        }

        // Handle frontend
        if (buildFrontend) {
            void this.frontendHandler
                .buildFrontendIfNeeded(name)
                .catch((err) => {
                    this.logger.error(
                        "Failed to build frontend for plugin '%s'",
                        name,
                        {
                            err
                        }
                    );
                });
        }

        this.workers.createWorker(pluginData);
        return true;
    }

    public async disablePlugin(name: string) {
        if (!this.pluginDataMap.has(name)) {
            return false;
        }
        const pluginData = this.pluginDataMap.get(name)!;
        const pluginWorker = this.workers
            .getPluginWorkers()
            .get(pluginData.info.name);
        // Remove menu items if needed
        const menuItems = pluginData.info.config?.menuItems;
        if (menuItems) {
            await this.frontendHandler.removeMenuItems(menuItems);
        }

        if (pluginWorker === undefined) {
            this.logger.mark('no plugin worker active for %s', name);
            return false;
        }

        pluginWorker.postMessage(['unload']);

        // Law-abiding plugins end on unload; terminate anyway so none keeps running in the background.
        setTimeout(() => {
            this.logger.mark('terminating plugin worker for %s', name);
            pluginWorker.terminate();
        }, 100).unref();

        this.frontendHandler.removeFrontendIfNeeded(name);

        this.workers.unloadPlugin(name);
        unregisterComponent(name);

        return true;
    }

    private folderChanged() {
        this.logger.debug('plugin folder changed');
        if (this.syncWorking) {
            this.logger.debug('sync already in process, queue another pass');
            this.syncQueued = true;
            return;
        }
        this.syncWorking = true;
        this.sync().finally(() => {
            this.syncWorking = false;
            if (this.syncQueued) {
                this.syncQueued = false;
                this.folderChanged();
            }
        });
    }

    public async setup(): Promise<PluginSetupResult> {
        try {
            await fsp.access(PLUGINS_FOLDER);
        } catch {
            this.logger.warn(
                `Plugins folder "${PLUGINS_FOLDER}" does not exist. Creating it now...`
            );
            await fsp.mkdir(PLUGINS_FOLDER, {recursive: true});
        }

        const result = await this.sync();
        if (!this.watcher) {
            this.watcher = fs.watch(PLUGINS_FOLDER, () => {
                this.folderChanged();
            });
        }
        return result;
    }

    public stopWatching(): void {
        this.watcher?.close();
        this.watcher = null;
        this.syncQueued = false;
    }

    public getPluginData() {
        return this.pluginDataMap;
    }

    public getFailedPlugins(): ReadonlyMap<string, string> {
        return this.failedPlugins;
    }

    private static safeNpmEnv(): NodeJS.ProcessEnv {
        const out: NodeJS.ProcessEnv = {};
        for (const key of NPM_ENV_ALLOW) {
            const v = process.env[key];
            if (v !== undefined) out[key] = v;
        }
        for (const [k, v] of Object.entries(process.env)) {
            if (v === undefined) continue;
            if (k.startsWith('NPM_CONFIG_')) out[k] = v;
            if (k === 'HTTP_PROXY' || k === 'HTTPS_PROXY' || k === 'NO_PROXY') {
                out[k] = v;
            }
            const lower = k.toLowerCase();
            if (
                lower === 'http_proxy' ||
                lower === 'https_proxy' ||
                lower === 'no_proxy'
            ) {
                out[k] = v;
            }
        }
        return out;
    }
}
