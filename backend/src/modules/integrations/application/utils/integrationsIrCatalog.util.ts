import type {
    CatalogFile,
    CatalogSource
} from '../types/integrationsIrCatalog.types';

function assertString(value: unknown, field: string): void {
    if (typeof value !== 'string' || value === '') {
        throw new Error(`ir catalog: missing or empty "${field}"`);
    }
}

export function assertCatalogShape(raw: unknown): asserts raw is CatalogFile {
    const file = raw as Partial<CatalogFile> | null;
    if (!file || typeof file !== 'object') {
        throw new Error('ir catalog: not an object');
    }
    const source = file.source as Partial<CatalogSource> | undefined;
    assertString(source?.repo, 'source.repo');
    assertString(source?.commit, 'source.commit');
    assertString(source?.license, 'source.license');
    if (!Array.isArray(file.remotes) || file.remotes.length === 0) {
        throw new Error('ir catalog: "remotes" missing or empty');
    }
    for (const remote of file.remotes) {
        assertString(remote?.id, 'remote.id');
        assertString(remote?.name, `remote ${remote?.id}: name`);
        assertString(remote?.brand, `remote ${remote?.id}: brand`);
        assertString(remote?.deviceType, `remote ${remote?.id}: deviceType`);
        assertString(remote?.sourcePath, `remote ${remote?.id}: sourcePath`);
        assertString(remote?.license, `remote ${remote?.id}: license`);
        assertString(remote?.content, `remote ${remote?.id}: content`);
        if (!Number.isInteger(remote?.codeCount) || remote.codeCount < 1) {
            throw new Error(`ir catalog: remote ${remote?.id}: bad codeCount`);
        }
    }
}
