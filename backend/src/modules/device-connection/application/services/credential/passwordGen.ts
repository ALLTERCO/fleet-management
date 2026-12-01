// Random password + Shelly digest ha1 helper.

import {createHash, randomBytes} from 'node:crypto';

import {envInt, envStr} from '@platform/config/envReader';

import {
    ALPHA_NUMERIC,
    ALPHA_NUMERIC_SYMBOLS,
    randomChars
} from '../../utils/deviceConnectionPasswordGen.util';

function alphabet(): string {
    const which = envStr(
        'FM_CREDENTIAL_PASSWORD_ALPHABET',
        'alphanumeric_symbols'
    );
    return which === 'alphanumeric' ? ALPHA_NUMERIC : ALPHA_NUMERIC_SYMBOLS;
}

function passwordLength(): number {
    return envInt('FM_CREDENTIAL_PASSWORD_LENGTH', 32, 12);
}

// First char is a letter or digit: a leading = + - @ reads as a formula in spreadsheets
export function generatePassword(): string {
    const len = passwordLength();
    return randomChars(ALPHA_NUMERIC, 1) + randomChars(alphabet(), len - 1);
}
