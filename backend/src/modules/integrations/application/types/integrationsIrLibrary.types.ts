export interface CatalogRemote {
    id: string;
    name: string;
    brand: string;
    deviceType: string;
    codeCount: number;
    protocols: string[];
    sourceRepo: string;
    sourcePath: string;
    license: string;
    /** Raw Flipper .ir file text — parsed by the standard import parser. */
    content: string;
}

export interface ParsedIrCode {
    name: string;
    protocol: string | null;
    /** Faithful record of the source row/signal; nothing renamed or dropped. */
    payload: Record<string, unknown>;
}

export interface ImportSkip {
    line: number;
    reason: string;
}

type IrImportFormat = 'irdb_csv' | 'flipper_ir';

export interface ParsedImport {
    format: IrImportFormat;
    codes: ParsedIrCode[];
    skipped: ImportSkip[];
}
