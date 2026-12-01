import {existsSync, type Stats} from 'node:fs';
import {lstat, stat, symlink, unlink} from 'node:fs/promises';
import path from 'node:path';

import {PlacesDashboardsFrontendFacade} from '@modules/places-dashboards/public/facade/placesDashboards.frontend.facade';
import {Injectable} from '@nestjs/common';
import {execInternal} from '@platform/rpc/services/Commander';

import {assertSafePluginName} from '../../utils/plugins/pluginName.utils';

@Injectable()
export class FrontendHandler {
    public constructor(
        private readonly frontend: PlacesDashboardsFrontendFacade
    ) {}

    public async addMenuItems(
        items: {name: string; link: string; icon?: string; iconUrl?: string}[]
    ) {
        const existing: Array<{name: string; link: string; icon: string}> =
            (await this.getMenuItems()) ?? [];

        for (const item of items) {
            const {name, link, icon, iconUrl} = item;
            // Use iconUrl if provided, otherwise use icon
            const iconValue = iconUrl || icon;

            // Check if item with same link already exists
            const existingItem = existing.find((e) => e.link === link);

            // If exists with same properties, skip
            if (
                existingItem &&
                existingItem.name === name &&
                existingItem.icon === iconValue
            ) {
                continue;
            }

            // If exists but with different properties, remove old one first
            if (existingItem) {
                await this.removeMenuItem(link);
            }

            await execInternal('Storage.SetItem', {
                registry: 'ui',
                key: 'menuItems',
                value: {name, link, icon: iconValue}
            });
        }
    }

    public async removeMenuItem(link: string) {
        return execInternal('Storage.RemoveItem', {
            registry: 'ui',
            key: 'menuItems',
            value: {link}
        });
    }

    public async removeMenuItems(
        items: {link?: unknown; [key: string]: unknown}[]
    ) {
        for (const item of items) {
            if (typeof item?.link !== 'string') continue;
            await this.removeMenuItem(item.link);
        }
    }

    public async buildFrontendIfNeeded(plugin: string) {
        const {source, dest} = this.getSrcDestPaths(plugin);

        if (!existsSync(source) || existsSync(dest)) {
            return;
        }
        // this will throw if the file does not exist
        await stat(path.join(dest, '../'));
        // hard links are not allowed for directories
        try {
            await symlink(source, dest);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'EEXIST') return;
            throw err;
        }
        // Rebuild frontend
        this.frontend.rebuild();
    }

    public async removeFrontendIfNeeded(plugin: string) {
        const {dest} = this.getSrcDestPaths(plugin);
        let st: Stats;
        try {
            st = await lstat(dest);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
                return;
            }
            throw err;
        }
        if (!st.isSymbolicLink()) {
            return;
        }

        //remove symlink
        try {
            await unlink(dest);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
            return;
        }

        // Rebuild frontend
        this.frontend.rebuild();
    }

    private getSrcDestPaths(plugin: string) {
        const safePlugin = assertSafePluginName(plugin);
        return {
            source: path.join(
                __dirname,
                '../../../../../../',
                'plugins',
                safePlugin,
                'frontend'
            ),
            dest: path.join(
                __dirname,
                '../../../../../../../',
                'frontend',
                'src/pages',
                'plugin',
                safePlugin
            )
        };
    }

    private async getMenuItems() {
        return await execInternal('Storage.GetItem', {
            registry: 'ui',
            key: 'menuItems'
        });
    }
}
