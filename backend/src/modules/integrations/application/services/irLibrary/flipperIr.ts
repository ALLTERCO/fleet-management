// Flipper .ir text parser: records start at each `name:` key; values stay verbatim; push shape is hardware-pending.

import {
    FILETYPE_RE,
    parsedSignalPayload,
    rawSignalPayload,
    splitRecords
} from '../../utils/integrationsFlipperIr.util';
import {IrImportParseError} from './irImportParseError';

import type {
    ImportSkip,
    ParsedIrCode
} from '../../types/integrationsIrLibrary.types';

export function parseFlipperIr(content: string): {
    codes: ParsedIrCode[];
    skipped: ImportSkip[];
} {
    const lines = content.split(/\r?\n/);
    const firstLine = lines.find((l) => l.trim() !== '');
    if (!firstLine || !FILETYPE_RE.test(firstLine.trim())) {
        throw new IrImportParseError(
            'not a Flipper .ir file: missing "Filetype: IR signals file" header'
        );
    }

    const codes: ParsedIrCode[] = [];
    const skipped: ImportSkip[] = [];
    for (const record of splitRecords(lines)) {
        const {name, type} = record.fields;
        if (!name) {
            skipped.push({line: record.line, reason: 'signal has no name'});
            continue;
        }
        if (type !== 'parsed' && type !== 'raw') {
            skipped.push({
                line: record.line,
                reason: `unknown signal type "${type ?? ''}" (expected parsed or raw)`
            });
            continue;
        }
        const payload =
            type === 'parsed'
                ? parsedSignalPayload(record.fields)
                : rawSignalPayload(record.fields);
        if (typeof payload === 'string') {
            skipped.push({line: record.line, reason: payload});
            continue;
        }
        codes.push({
            name,
            protocol:
                type === 'parsed' ? (record.fields.protocol ?? null) : 'raw',
            payload
        });
    }
    return {codes, skipped};
}
