// The JSON schema only bounds type and length, so IANA timezone and BCP-47 locale are checked here.

import RpcError from '@platform/rpc/types/RpcError';
import {
    isValidCountryCode,
    isValidTimezone
} from '@platform/shared/services/isoData';

import {isValidLocale} from '../../application/utils/organizationProfileValidation.util';

export function assertValidProfilePatch(patch: {
    countryCode?: string | null;
    timezoneDefault?: string | null;
    localeDefault?: string | null;
    metadata?: Record<string, unknown>;
}): void {
    if (
        typeof patch.countryCode === 'string' &&
        !isValidCountryCode(patch.countryCode)
    ) {
        throw RpcError.InvalidParams('Invalid country code');
    }
    if (
        patch.metadata &&
        Object.hasOwn(patch.metadata, 'operationalVerdictPolicies')
    ) {
        throw RpcError.InvalidParams(
            'Operational policies must be changed through Operations methods'
        );
    }
    if (
        typeof patch.timezoneDefault === 'string' &&
        !isValidTimezone(patch.timezoneDefault)
    ) {
        throw RpcError.InvalidParams(
            `Unknown timezone '${patch.timezoneDefault}'`
        );
    }
    if (
        typeof patch.localeDefault === 'string' &&
        !isValidLocale(patch.localeDefault)
    ) {
        throw RpcError.InvalidParams(`Invalid locale '${patch.localeDefault}'`);
    }
}
