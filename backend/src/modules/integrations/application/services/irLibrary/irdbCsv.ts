// One IRDB CSV file is one remote; brand and device type come from the directory path, as user input.

import {
    IRDB_HEADER,
    isIntegerString,
    splitCsvLine
} from '../../utils/integrationsIrdbCsv.util';
import {IrImportParseError} from './irImportParseError';

import type {
    ImportSkip,
    ParsedIrCode
} from '../../types/integrationsIrLibrary.types';

export function parseIrdbCsv(content: string): {
    codes: ParsedIrCode[];
    skipped: ImportSkip[];
} {
    const lines = content.split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => l.trim() !== '');
    if (headerIdx === -1) {
        throw new IrImportParseError('IRDB CSV is empty');
    }
    const header = splitCsvLine(lines[headerIdx].trim()).map((f) =>
        f.trim().toLowerCase()
    );
    const headerOk =
        header.length === IRDB_HEADER.length &&
        IRDB_HEADER.every((h, i) => header[i] === h);
    if (!headerOk) {
        throw new IrImportParseError(
            `not an IRDB CSV: expected header "${IRDB_HEADER.join(',')}", got "${lines[headerIdx].trim()}"`
        );
    }

    const codes: ParsedIrCode[] = [];
    const skipped: ImportSkip[] = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        const raw = lines[i].trim();
        if (raw === '') continue;
        const lineNo = i + 1;
        const fields = splitCsvLine(raw).map((f) => f.trim());
        if (fields.length !== IRDB_HEADER.length) {
            skipped.push({
                line: lineNo,
                reason: `expected ${IRDB_HEADER.length} columns, got ${fields.length}`
            });
            continue;
        }
        const [functionName, protocol, device, subdevice, fn] = fields;
        if (functionName === '') {
            skipped.push({line: lineNo, reason: 'empty functionname'});
            continue;
        }
        if (
            !isIntegerString(device) ||
            !isIntegerString(subdevice) ||
            !isIntegerString(fn)
        ) {
            skipped.push({
                line: lineNo,
                reason: 'device/subdevice/function must be integers'
            });
            continue;
        }
        codes.push({
            name: functionName,
            protocol: protocol === '' ? null : protocol,
            payload: {
                format: 'irdb',
                protocol,
                device: Number(device),
                subdevice: Number(subdevice),
                function: Number(fn)
            }
        });
    }
    return {codes, skipped};
}
