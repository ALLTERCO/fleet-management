// Extension is the declared intent; the parser verifies content; unknown ones are rejected, never sniffed.

import {parseFlipperIr} from './flipperIr';
import {parseIrdbCsv} from './irdbCsv';
import {IrImportParseError} from './irImportParseError';

import type {ParsedImport} from '../../types/integrationsIrLibrary.types';

export function parseImportFile(
    filename: string,
    content: string
): ParsedImport {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.csv')) {
        return {format: 'irdb_csv', ...parseIrdbCsv(content)};
    }
    if (lower.endsWith('.ir')) {
        return {format: 'flipper_ir', ...parseFlipperIr(content)};
    }
    throw new IrImportParseError(
        `unsupported file "${filename}": expected .csv (IRDB) or .ir (Flipper)`
    );
}
