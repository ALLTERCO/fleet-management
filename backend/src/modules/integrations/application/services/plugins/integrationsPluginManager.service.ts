/** Management namespace `plugin`: Upload/Remove need admin; List is open to any user, secrets redacted. */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import {PLUGIN_LIST_PARAMS_SCHEMA} from '@contracts/plugin';
import {
    PluginRemoveParamsSchemaDto,
    PluginUploadParamsSchemaDto
} from '@contracts/plugin.params.dto';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {PLUGINS_FOLDER, tuning} from '@platform/config';
import {getComponent} from '@platform/rpc/services/Commander';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {redactSecrets} from '@platform/rpc/utils/redact';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {PluginLoader} from './pluginLoader';

import type {Caller} from '@platform/rpc/Caller';
import type {PluginData} from '@platform/rpc/types';

// redactSecrets lives in rpc/redact.ts; importing this component TDZ-faults in a bare node --test context.

/** The fleet-wide plugin registry: list, upload and remove. */
@Injectable()
export class IntegrationsPluginManagerService {
    private readonly logger = getLogger('Component plugin');

    constructor(private readonly pluginLoader: PluginLoader) {}

    list(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            PLUGIN_LIST_PARAMS_SCHEMA
        );
        const pluginsMap = this.pluginLoader.listPlugins() as Record<
            string,
            PluginData & {config?: unknown}
        >;
        // Raw config can carry instance secrets — provider support only.
        const seeSecrets = identityAccess.canUsePlatformAdmin(sender);
        const items = Object.entries(pluginsMap).map(([name, plugin]) => {
            // Commander.registerComponent lowercases the key; match it or a `plugin:Foo` lookup misses.
            const rawConfig = getComponent(
                `plugin:${name.toLowerCase()}`
            )?.getConfig();
            const config = seeSecrets ? rawConfig : redactSecrets(rawConfig);
            return {name, ...plugin, config};
        });
        return buildListResponse(items, items.length, 0, 0);
    }

    // Plugins run in-process fleet-wide — provider support only.
    async upload(v: PluginUploadParamsSchemaDto) {
        if (v.data.length > 67_108_864) {
            // 67MB base64 ≈ 50MB decoded
            throw DomainError.invalidParams(
                'Plugin data must be under 50MB (67MB base64-encoded)'
            );
        }
        const fileData = Buffer.from(v.data, 'base64');
        // OWASP ASVS V12.2.1 post-decode cap: base64 length is only an upper bound; padding can fill ~75% of it.
        if (fileData.byteLength > tuning.plugin.maxDecodedBytes) {
            throw DomainError.invalidParams(
                `Plugin decoded size ${fileData.byteLength} exceeds cap ${tuning.plugin.maxDecodedBytes}`
            );
        }
        const filePath = path.join(PLUGINS_FOLDER, 'upload.zip');
        await fs.writeFile(filePath, fileData);
        return null;
    }

    async remove(v: PluginRemoveParamsSchemaDto) {
        const dir = path.resolve(PLUGINS_FOLDER, v.name);
        const pluginsRoot = path.resolve(PLUGINS_FOLDER) + path.sep;
        if (!dir.startsWith(pluginsRoot)) {
            throw DomainError.invalidParams('Invalid plugin name');
        }
        // Resolve symlinks to prevent escape via symlinked directories
        let realDir: string;
        try {
            realDir = fsSync.realpathSync(dir);
        } catch {
            // Directory doesn't exist — nothing to delete
            return {removed: v.name};
        }
        const realRoot = fsSync.realpathSync(PLUGINS_FOLDER) + path.sep;
        if (!realDir.startsWith(realRoot)) {
            throw DomainError.invalidParams('Invalid plugin path');
        }
        await this.pluginLoader.disablePlugin(v.name);
        try {
            await fs.rm(dir, {recursive: true, force: true});
            this.logger.mark(`Deleted plugin folder: ${dir}`);
        } catch (err) {
            this.logger.error(`Failed to delete plugin folder ${dir}`, {err});
            throw err;
        }
        return {removed: v.name};
    }
}
