import {createHash, createHmac, hkdfSync, timingSafeEqual} from 'node:crypto';

import type {ArchiveSeal} from '../types/organizationLifecycleBackup.types';
import type {SealSubject} from '../types/organizationLifecycleBackupArchiveSeal.types';

const SEAL_INFO = 'fleet/backup-archive-seal/v1';

export const HASH_STEP_BYTES = 64 * 1024;

const BUFFER_HASH_STEP_BYTES = 1024 * 1024;

export function deriveKey(material: string): Buffer {
    return Buffer.from(hkdfSync('sha256', material, '', SEAL_INFO, 32));
}

export function macOf(
    key: Buffer,
    subject: SealSubject,
    sha256: string,
    size: number
): string {
    return createHmac('sha256', key)
        .update(`${subject.id}\n${subject.source}\n${sha256}\n${size}`)
        .digest('hex');
}

export function equalHex(a: string, b: string): boolean {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
}

export function isArchiveSeal(value: unknown): value is ArchiveSeal {
    if (typeof value !== 'object' || value === null) return false;
    const seal = value as Record<string, unknown>;
    return (
        typeof seal.sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(seal.sha256) &&
        typeof seal.size === 'number' &&
        Number.isSafeInteger(seal.size) &&
        seal.size >= 0 &&
        (seal.mac === undefined || typeof seal.mac === 'string') &&
        (seal.keyId === undefined || typeof seal.keyId === 'string')
    );
}

// Hash in steps with a yield between them so a 50 MiB import does not hold the loop.
export async function hashBufferAsync(buffer: Buffer): Promise<string> {
    const hash = createHash('sha256');
    for (
        let offset = 0;
        offset < buffer.length;
        offset += BUFFER_HASH_STEP_BYTES
    ) {
        hash.update(buffer.subarray(offset, offset + BUFFER_HASH_STEP_BYTES));
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return hash.digest('hex');
}
