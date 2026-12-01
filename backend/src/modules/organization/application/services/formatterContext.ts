// Column constraints keep org locale, currency and unit system safe for Intl, so no validation here.

import {dashboardDefaults} from '@platform/config/dashboardDefaults';
import {
    DEFAULT_LOCALE,
    type FormatterContext
} from '@platform/shared/utils/localeNumber';

import {getOrganizationProfile} from './organizationModel';

import type {OrganizationProfile} from '@contracts/organization';
import type {
    FormatterContextLoaders,
    FormatterContextSender
} from '../../public/types/organization.types';

const defaultLoaders: FormatterContextLoaders = {
    loadProfile: getOrganizationProfile
};

function fromProfile(profile: OrganizationProfile): FormatterContext {
    return {
        locale: profile.localeDefault ?? DEFAULT_LOCALE,
        currency: profile.currencyDefault ?? dashboardDefaults().currency,
        unitSystem: profile.unitSystemDefault ?? 'metric'
    };
}

function defaultContext(): FormatterContext {
    return {
        locale: DEFAULT_LOCALE,
        currency: dashboardDefaults().currency,
        unitSystem: 'metric'
    };
}

// A sender without an org gets the env defaults, otherwise the org's locale, currency and unit system.
export async function buildFormatterContext(
    sender: FormatterContextSender,
    loaders: FormatterContextLoaders = defaultLoaders
): Promise<FormatterContext> {
    const orgId = sender.getOrganizationId();
    if (!orgId) return defaultContext();
    return fromProfile(await loaders.loadProfile(orgId));
}
