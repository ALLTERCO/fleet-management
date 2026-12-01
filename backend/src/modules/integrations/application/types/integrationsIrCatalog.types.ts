import type {CatalogRemote} from './integrationsIrLibrary.types';

export interface CatalogSource {
    repo: string;
    commit: string;
    license: string;
    licenseNote: string;
}

export interface CatalogFile {
    source: CatalogSource;
    remotes: CatalogRemote[];
}
