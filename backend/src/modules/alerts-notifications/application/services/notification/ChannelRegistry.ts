import {
    CHANNEL_PROVIDER_DESCRIPTORS,
    type ChannelProvider,
    type ChannelProviderDescriptor
} from '../../../../../types/api/channel';
import {OrganizationIntegrationConfigFacade} from '../../../../organization/public/facade/organization.integrationConfig.facade';
import {enforceEmailAttachmentLimit} from '../delivery/emailAttachments';
import {getEmailCaps} from '../delivery/emailCaps';
import {enforceDkimAlignment} from '../delivery/emailDkim';

type JsonRecord = Record<string, unknown>;

export interface ValidatedChannelConfig {
    publicConfig: JsonRecord;
    secretConfig: JsonRecord;
    fullConfig: JsonRecord;
    hasSecretFields: boolean;
}

export function listChannelProviderDescriptors(): {
    items: ChannelProviderDescriptor[];
} {
    const caps = getEmailCaps();
    return {
        items: CHANNEL_PROVIDER_DESCRIPTORS.map((item) =>
            item.key === 'email_smtp' ? {...item, emailCaps: caps} : {...item}
        )
    };
}

export function validateChannelConfig(
    integrationConfig: OrganizationIntegrationConfigFacade,
    provider: ChannelProvider,
    config: JsonRecord
): ValidatedChannelConfig {
    enforceProviderSpecificRules(provider, config);
    return integrationConfig.validateIntegrationConfig(provider, config);
}

export function mergeChannelConfigPatch(
    integrationConfig: OrganizationIntegrationConfigFacade,
    provider: ChannelProvider,
    currentPublicConfig: unknown,
    currentSecretConfig: unknown,
    patchConfig: JsonRecord
): ValidatedChannelConfig {
    const merged = integrationConfig.mergeIntegrationConfigPatch(
        provider,
        currentPublicConfig,
        currentSecretConfig,
        patchConfig
    );
    enforceProviderSpecificRules(provider, merged.publicConfig);
    return merged;
}

export function mergeChannelConfig(
    integrationConfig: OrganizationIntegrationConfigFacade,
    provider: ChannelProvider,
    publicConfig: unknown,
    secretConfig: unknown
): JsonRecord {
    return integrationConfig.mergeIntegrationConfig(
        provider,
        publicConfig,
        secretConfig
    );
}

function enforceProviderSpecificRules(
    provider: ChannelProvider,
    config: JsonRecord
): void {
    if (provider !== 'email_smtp') return;
    enforceEmailAttachmentLimit(config.attachments);
    enforceDkimAlignment(config);
}
