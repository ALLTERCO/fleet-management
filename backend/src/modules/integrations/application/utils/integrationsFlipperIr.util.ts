import type {RawRecord} from '../types/integrationsFlipperIr.types';

export const FILETYPE_RE = /^Filetype:\s*IR\s+(signals|library)\s+file$/i;

export function splitRecords(lines: string[]): RawRecord[] {
    const records: RawRecord[] = [];
    let current: RawRecord | null = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line === '' || line.startsWith('#')) continue;
        const sep = line.indexOf(':');
        if (sep === -1) continue;
        const key = line.slice(0, sep).trim().toLowerCase();
        const value = line.slice(sep + 1).trim();
        if (key === 'filetype' || key === 'version') continue;
        if (key === 'name') {
            current = {line: i + 1, fields: {name: value}};
            records.push(current);
            continue;
        }
        if (current) current.fields[key] = value;
    }
    return records;
}

export function parsedSignalPayload(
    fields: Record<string, string>
): Record<string, unknown> | string {
    const missing = ['protocol', 'address', 'command'].filter(
        (k) => !fields[k]
    );
    if (missing.length > 0) {
        return `parsed signal missing ${missing.join(', ')}`;
    }
    return {
        format: 'flipper',
        type: 'parsed',
        protocol: fields.protocol,
        address: fields.address,
        command: fields.command
    };
}

export function rawSignalPayload(
    fields: Record<string, string>
): Record<string, unknown> | string {
    const missing = ['frequency', 'duty_cycle', 'data'].filter(
        (k) => !fields[k]
    );
    if (missing.length > 0) {
        return `raw signal missing ${missing.join(', ')}`;
    }
    const frequency = Number(fields.frequency);
    const dutyCycle = Number(fields.duty_cycle);
    if (!Number.isFinite(frequency) || !Number.isFinite(dutyCycle)) {
        return 'raw signal frequency/duty_cycle must be numeric';
    }
    if (!/^\d+(\s+\d+)*$/.test(fields.data)) {
        return 'raw signal data must be space-separated integers';
    }
    return {
        format: 'flipper',
        type: 'raw',
        frequency,
        duty_cycle: dutyCycle,
        data: fields.data
    };
}
