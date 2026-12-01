import {createHash, randomBytes} from 'node:crypto';

export const ALPHA_NUMERIC =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const ALPHA_NUMERIC_SYMBOLS = `${ALPHA_NUMERIC}!@#$%^&*()-_=+[]{};:,.<>?`;

// Discard bytes that would add modulo bias; alphabets are 62 or 87 so ~3% are discarded
export function randomChars(a: string, count: number): string {
    const cutoff = Math.floor(256 / a.length) * a.length;
    let out = '';
    while (out.length < count) {
        const buf = randomBytes(count * 2);
        for (let i = 0; i < buf.length && out.length < count; i++) {
            if (buf[i] < cutoff) out += a[buf[i] % a.length];
        }
    }
    return out;
}

// Shelly digest ha1 = SHA256(username:realm:password)
export function computeHa1(
    username: string,
    realm: string,
    password: string
): string {
    return createHash('sha256')
        .update(`${username}:${realm}:${password}`, 'utf8')
        .digest('hex');
}
