export const SSL_CA_UNVERIFIED = '*';

export const SSL_CA_BUILT_IN = 'ca.pem';

export const SSL_CA_USER = 'user_ca.pem';

// Names only a private network resolves; a public CA never signs these.
export const PRIVATE_SUFFIXES = [
    'local',
    'lan',
    'internal',
    'home',
    'localdomain',
    'intranet',
    'corp',
    'private',
    'test'
];

export function isTlsUrl(serverUrl: string): boolean {
    return serverUrl.startsWith('wss://');
}
