import * as fs from 'node:fs/promises';
import path from 'node:path';

import {PLUGINS_FOLDER} from '@platform/config';
import {tuning} from '@platform/config/tuning';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import AdmZip from 'adm-zip';

import {isPluginInfo} from '../../utils/integrationsDirectoryScanner.util';
import {normalisePluginName} from '../../utils/plugins/pluginName.utils';

import type {PluginInfo} from '@platform/rpc/types';

interface LoadedPluginData {
    pluginInfo: PluginInfo;
    pluginFolder: string;
}

export class DirectoryScanner {
    private static readonly logger = getLogger('plugin-loader');

    private static async readPluginDir(
        entry: string,
        loadedPlugins: string[]
    ): Promise<LoadedPluginData | undefined> {
        // .gitkeep is not a plugin
        if (entry === '.gitkeep') return;
        try {
            const pluginFolder = path.join(PLUGINS_FOLDER, entry);
            const folderStat = await fs.stat(pluginFolder);

            if (!folderStat.isDirectory()) {
                DirectoryScanner.logger.error(
                    `'${pluginFolder}' is not a folder?`
                );
                return;
            }
            const filePath = path.join(pluginFolder, 'package.json');
            const packageJsonFile = await fs.readFile(filePath);
            const pluginInfo = JSON.parse(packageJsonFile.toString('utf8'));
            // Check if pluginInfo(package.json) has all the required information
            if (!isPluginInfo(pluginInfo)) {
                DirectoryScanner.logger.error(
                    `Invalid data format in 'package.json' in '${pluginFolder}'.`
                );
                return undefined;
            }

            const pluginName = normalisePluginName(pluginInfo.name);
            if (!pluginName) {
                DirectoryScanner.logger.error(
                    `Unsafe plugin name in 'package.json' in '${pluginFolder}'.`
                );
                return undefined;
            }
            pluginInfo.name = pluginName;

            if (loadedPlugins.includes(pluginInfo.name)) {
                DirectoryScanner.logger.debug(
                    'skipping plugin %s, already loaded',
                    pluginInfo.name
                );
                return undefined;
            }

            return {pluginInfo, pluginFolder};
        } catch (e) {
            DirectoryScanner.logger.error('General load error', {err: e});
            return undefined;
        }
    }

    private static async unzip(entry: string) {
        if (!entry.endsWith('.zip')) return;
        const fullpath = path.join(PLUGINS_FOLDER, entry);

        DirectoryScanner.logger.debug(
            'we have detected an uploaded plugin',
            entry,
            fullpath
        );

        const zip = new AdmZip(fullpath);
        const entries = zip.getEntries();

        // Zip-bomb guards — entry count, nesting depth, total uncompressed bytes.
        if (entries.length > tuning.plugin.maxFiles) {
            await bestEffort('rm.plugin-zip-rejected', fs.rm(fullpath));
            throw new Error(
                `plugin zip rejected: ${entries.length} entries exceeds max ${tuning.plugin.maxFiles}`
            );
        }
        let totalBytes = 0;
        const resolvedPlugins = path.resolve(PLUGINS_FOLDER);
        for (const e of entries) {
            const depth =
                e.entryName.split('/').filter((s) => s.length > 0).length - 1;
            if (depth > tuning.plugin.maxDepth) {
                await bestEffort('rm.plugin-zip-rejected', fs.rm(fullpath));
                throw new Error(
                    `plugin zip rejected: entry "${e.entryName}" exceeds max depth ${tuning.plugin.maxDepth}`
                );
            }
            totalBytes += e.header.size;
            if (totalBytes > tuning.plugin.maxUncompressedBytes) {
                await bestEffort('rm.plugin-zip-rejected', fs.rm(fullpath));
                throw new Error(
                    `plugin zip rejected: uncompressed total exceeds ${tuning.plugin.maxUncompressedBytes} bytes`
                );
            }
            const target = path.resolve(PLUGINS_FOLDER, e.entryName);
            if (!target.startsWith(resolvedPlugins + path.sep)) {
                DirectoryScanner.logger.warn(
                    'Zip entry path traversal blocked: %s',
                    e.entryName
                );
                continue;
            }
            // overwrite=false — collisions require manual cleanup.
            zip.extractEntryTo(e, PLUGINS_FOLDER, true, false);
        }

        const macosDir = path.join(PLUGINS_FOLDER, '__MACOSX');
        await bestEffort(
            'rm.plugin-macosx-meta',
            fs.rm(macosDir, {recursive: true, force: true})
        );

        await fs.rm(fullpath);
        DirectoryScanner.logger.debug('unzipped & deleted ', entry);
    }

    public static async scanPluginsDir(
        loadedPlugins: string[] = []
    ): Promise<LoadedPluginData[]> {
        let dir: string[] = [];
        try {
            dir = await fs.readdir(PLUGINS_FOLDER);
        } catch (e) {
            DirectoryScanner.logger.warn(
                'Failed to scan dir %s',
                PLUGINS_FOLDER,
                {err: e}
            );
            return [];
        }

        const zipped = dir.find((entry) => entry.endsWith('.zip'));
        if (zipped) {
            await DirectoryScanner.unzip(zipped);
            return await DirectoryScanner.scanPluginsDir(loadedPlugins);
        }

        const pluginDataArr: LoadedPluginData[] = [];

        for (const entry of dir) {
            const pluginData = await DirectoryScanner.readPluginDir(
                entry,
                loadedPlugins
            );
            if (pluginData) {
                pluginDataArr.push(pluginData);
            }
        }

        return pluginDataArr;
    }
}
