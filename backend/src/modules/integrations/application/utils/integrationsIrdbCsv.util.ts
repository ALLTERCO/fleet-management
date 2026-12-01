export const IRDB_HEADER = [
    'functionname',
    'protocol',
    'device',
    'subdevice',
    'function'
] as const;

// Minimal CSV splitter with double-quote support ("a,b" stays one field): quoted function names must not break.
export function splitCsvLine(line: string): string[] {
    const fields: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"' && line[i + 1] === '"') {
                current += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                current += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            fields.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    fields.push(current);
    return fields;
}

export function isIntegerString(v: string): boolean {
    return /^-?\d+$/.test(v);
}
