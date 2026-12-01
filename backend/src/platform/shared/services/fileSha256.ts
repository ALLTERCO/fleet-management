import crypto from 'node:crypto';
import fs from 'node:fs';

/** SHA-256 hex digest of a file, read as a stream. */
export async function computeSha256(filePath: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    for await (const chunk of stream) {
        hash.update(chunk);
    }
    return hash.digest('hex');
}
