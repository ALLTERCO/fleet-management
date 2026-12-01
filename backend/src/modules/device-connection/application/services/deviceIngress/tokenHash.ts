import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';

import {isDevMode} from '@platform/config/devMode';
import {envOptionalStr, envStr} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';

import {
    DEFAULT_TEST_PEPPER,
    tokenPrefix
} from '../../utils/deviceConnectionTokenHash.util';

import type {RawIngressToken} from '../../types/deviceConnectionTokenHash.types';

export function createRawIngressToken(): RawIngressToken {
    const bytes = tuning.deviceIngress.tokenBytes;
    const prefix = tuning.deviceIngress.tokenPrefix;
    const secret = randomBytes(bytes).toString('base64url');
    return {
        token: `${prefix}_${secret}`,
        prefix: tokenPrefix(`${prefix}_${secret}`)
    };
}

export function hashIngressToken(token: string): string {
    return createHash('sha256')
        .update(`${tokenPepper()}:${token}`, 'utf8')
        .digest('hex');
}

export function assertIngressTokenPepperConfigured(): void {
    tokenPepper();
}

export function verifyTokenHash(token: string, expectedHash: string): boolean {
    const actual = Buffer.from(hashIngressToken(token), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return (
        actual.length === expected.length && timingSafeEqual(actual, expected)
    );
}

function tokenPepper(): string {
    const pepper = envOptionalStr('FM_DEVICE_INGRESS_TOKEN_PEPPER');
    if (pepper) return pepper;
    if (requiresConfiguredPepper()) {
        throw new Error(
            'FM_DEVICE_INGRESS_TOKEN_PEPPER is required outside dev/test'
        );
    }
    return DEFAULT_TEST_PEPPER;
}

// Public fallback only in dev/test; checked at call time so tests can toggle the env
function requiresConfiguredPepper(): boolean {
    if (tuning.deviceIngress.tokenPepperRequired) return true;
    return !isDevOrTest();
}

// Read at call time, not tuning.db.underNodeTest (frozen at load), so tests can toggle it
function isDevOrTest(): boolean {
    return isDevMode() || envStr('NODE_TEST_CONTEXT', '').length > 0;
}
