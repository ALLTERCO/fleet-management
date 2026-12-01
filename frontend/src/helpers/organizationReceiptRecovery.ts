import {IS_CLIENT_BUILD} from '@build-mode';
import {isRoutePath, routePathOf} from '@/helpers/appPath';
import {localReturnPath} from '@/helpers/authReturn';

export const ORGANIZATION_RECEIPT_PATH = '/organization-closure-receipt';
export const CLOSURE_RECOVERY_KEY = 'fleet-organization-closure';
const RECEIPT_SIGN_IN_KEY = 'fleet-organization-receipt-sign-in';

export function organizationReceiptHref(): string {
    return `${import.meta.env.BASE_URL}${ORGANIZATION_RECEIPT_PATH.slice(1)}`;
}

export function isOrganizationReceiptReturn(value: unknown): boolean {
    const path = localReturnPath(value);
    if (!path) return false;
    const url = new URL(path, window.location.origin);
    return (
        routePathOf(url.pathname) === ORGANIZATION_RECEIPT_PATH &&
        !url.search &&
        !url.hash
    );
}

export function beginOrganizationReceiptSignIn(): void {
    sessionStorage.setItem(RECEIPT_SIGN_IN_KEY, ORGANIZATION_RECEIPT_PATH);
}

export function endOrganizationReceiptSignIn(): void {
    sessionStorage.removeItem(RECEIPT_SIGN_IN_KEY);
}

export function isOrganizationReceiptContext(): boolean {
    if (IS_CLIENT_BUILD) return false;
    return (
        isRoutePath(ORGANIZATION_RECEIPT_PATH) ||
        (isRoutePath('/callback') &&
            sessionStorage.getItem(RECEIPT_SIGN_IN_KEY) ===
                ORGANIZATION_RECEIPT_PATH)
    );
}

export function recoverOrganizationReceiptAfterTenantRefusal(): boolean {
    if (IS_CLIENT_BUILD) return false;
    try {
        const recovery = JSON.parse(
            sessionStorage.getItem(CLOSURE_RECOVERY_KEY) ?? 'null'
        );
        if (
            typeof recovery?.owner !== 'string' ||
            typeof recovery?.key !== 'string'
        )
            return false;
        window.location.replace(organizationReceiptHref());
        return true;
    } catch {
        return false;
    }
}
