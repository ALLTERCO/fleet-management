// CC0 Flipper-IRDB pack from scripts/build-ir-catalog.ts, read once (cwd-rooted); missing or corrupt fails loud.

import {readFileSync} from 'node:fs';
import path from 'node:path';

import {Injectable} from '@nestjs/common';

import {assertCatalogShape} from '../../utils/integrationsIrCatalog.util';

import type {
    CatalogFile,
    CatalogSource
} from '../../types/integrationsIrCatalog.types';
import type {CatalogRemote} from '../../types/integrationsIrLibrary.types';

interface CatalogFilters {
    query?: string;
    brand?: string;
    deviceType?: string;
}

/** What readers of the bundled pack rely on: provenance, lookup and browse. */
interface IrRemoteCatalogReading {
    catalogSource(): CatalogSource;
    getCatalogRemote(id: string): CatalogRemote | undefined;
    searchCatalog(filters: CatalogFilters): CatalogRemote[];
}

/** The bundled pack, read once per instance (one instance per process). */
@Injectable()
export class IrCatalog implements IrRemoteCatalogReading {
    private static readonly DEFAULT_CATALOG_PATH = path.join(
        process.cwd(),
        'static/ir-catalog/catalog.json'
    );

    private catalogPath = IrCatalog.DEFAULT_CATALOG_PATH;
    private cached: CatalogFile | null = null;

    public catalogSource(): CatalogSource {
        return this.loadCatalogOnce().source;
    }

    public getCatalogRemote(id: string): CatalogRemote | undefined {
        return this.loadCatalogOnce().remotes.find(
            (remote) => remote.id === id
        );
    }

    /** Case-insensitive browse: substring query, exact brand/deviceType. */
    public searchCatalog(filters: CatalogFilters): CatalogRemote[] {
        const query = filters.query?.trim().toLowerCase();
        const brand = filters.brand?.trim().toLowerCase();
        const deviceType = filters.deviceType?.trim().toLowerCase();
        return this.loadCatalogOnce().remotes.filter((remote) => {
            if (brand && remote.brand.toLowerCase() !== brand) return false;
            if (deviceType && remote.deviceType.toLowerCase() !== deviceType) {
                return false;
            }
            if (!query) return true;
            return [remote.name, remote.brand, remote.deviceType].some(
                (field) => field.toLowerCase().includes(query)
            );
        });
    }

    /** Test seam: point the loader at a fixture pack (undefined = default). */
    public setCatalogPathForTests(fixturePath?: string): void {
        this.catalogPath = fixturePath ?? IrCatalog.DEFAULT_CATALOG_PATH;
        this.cached = null;
    }

    private loadCatalogOnce(): CatalogFile {
        if (this.cached) return this.cached;
        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(this.catalogPath, 'utf8'));
        } catch (err: unknown) {
            const cause = err instanceof Error ? err.message : String(err);
            throw new Error(
                `ir catalog unreadable at ${this.catalogPath}: ${cause}`
            );
        }
        assertCatalogShape(raw);
        this.cached = raw;
        return this.cached;
    }
}
