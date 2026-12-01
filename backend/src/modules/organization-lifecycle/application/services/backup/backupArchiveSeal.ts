// Only a changed hash or size blocks a restore; a MAC problem is only reported, so a new-key install restores.

import {createHash} from 'node:crypto';

import {
    secretEncryptionKey,
    secretEncryptionKeyId,
    secretEncryptionPreviousKey
} from '@platform/config/secrets';

import {
    deriveKey,
    equalHex,
    HASH_STEP_BYTES,
    macOf
} from '../../utils/organizationLifecycleBackupArchiveSeal.util';

import type {FileHandle} from 'node:fs/promises';
import type {ArchiveSeal} from '../../types/organizationLifecycleBackup.types';
import type {
    SealSubject,
    SealVerdict
} from '../../types/organizationLifecycleBackupArchiveSeal.types';

function currentKey(): {key: Buffer; keyId: string} | null {
    try {
        return {
            key: deriveKey(secretEncryptionKey()),
            keyId: secretEncryptionKeyId()
        };
    } catch {
        // Boot refuses to run without a key; only a bare test process gets here.
        return null;
    }
}

export function sealArchive(
    subject: SealSubject,
    sha256: string,
    size: number
): ArchiveSeal {
    const active = currentKey();
    if (!active) return {sha256, size};
    return {
        sha256,
        size,
        keyId: active.keyId,
        mac: macOf(active.key, subject, sha256, size)
    };
}

export function verifySealMac(
    subject: SealSubject,
    seal: ArchiveSeal
): SealVerdict {
    if (!seal.mac || !seal.keyId) return 'unknown_key';
    const active = currentKey();
    const previous = secretEncryptionPreviousKey();
    let key: Buffer | null = null;
    if (active && active.keyId === seal.keyId) key = active.key;
    else if (previous && previous.keyId === seal.keyId) {
        key = deriveKey(previous.keyMaterial);
    }
    if (!key) return 'unknown_key';
    return equalHex(seal.mac, macOf(key, subject, seal.sha256, seal.size))
        ? 'ok'
        : 'bad_mac';
}

// Reads to the end of the handle, so a file that grew shows in `bytes`.
export async function hashFileHandle(
    handle: FileHandle
): Promise<{sha256: string; bytes: number}> {
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(HASH_STEP_BYTES);
    let position = 0;
    for (;;) {
        const {bytesRead} = await handle.read(chunk, 0, chunk.length, position);
        if (bytesRead <= 0) break;
        hash.update(chunk.subarray(0, bytesRead));
        position += bytesRead;
    }
    return {sha256: hash.digest('hex'), bytes: position};
}
