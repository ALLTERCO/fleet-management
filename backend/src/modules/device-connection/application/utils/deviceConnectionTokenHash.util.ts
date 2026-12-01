// Public value, dev/test only; elsewhere fail loud or attackers could forge token hashes
export const DEFAULT_TEST_PEPPER = 'device-ingress-test-pepper';

export function tokenPrefix(token: string): string {
    return token.length <= 9 ? token : token.slice(0, 9);
}
