import {tuning} from '@platform/config/tuning';
import {DomainError} from '@platform/shared/errors/domainError';

// Must fail loud when unconfigured: a silently broken link looks like a working feature
export function requirePublicWsBaseUrl(): string {
    const url = tuning.deviceIngress.publicWsBaseUrl.trim();
    if (url) return url;
    throw DomainError.invalidParams(
        'FM_DEVICE_INGRESS_PUBLIC_WS_BASE_URL is required'
    );
}
