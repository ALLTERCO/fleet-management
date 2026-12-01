// organization's integration config helpers for other modules; every method forwards, nothing runs at construction.
import {Injectable} from '@nestjs/common';

import * as IntegrationConfig from '../../application/utils/integrationConfig.utils';

import type {ChannelProvider} from '@contracts/channel';

/** Channel and integration config helpers that class callers in other modules use. */
@Injectable()
export class OrganizationIntegrationConfigFacade {
    /** The providers whose stored header values are secrets. */
    public headerSecretProviders(): ReadonlySet<ChannelProvider> {
        return IntegrationConfig.HEADER_SECRET_PROVIDERS;
    }

    /** Forwards to IntegrationConfig.redactSecretHeadersForResponse. */
    public redactSecretHeadersForResponse(
        ...args: Parameters<
            typeof IntegrationConfig.redactSecretHeadersForResponse
        >
    ) {
        return IntegrationConfig.redactSecretHeadersForResponse(...args);
    }

    /** Forwards to IntegrationConfig.splitIntegrationConfig. */
    public splitIntegrationConfig(
        ...args: Parameters<typeof IntegrationConfig.splitIntegrationConfig>
    ) {
        return IntegrationConfig.splitIntegrationConfig(...args);
    }

    /** Forwards to IntegrationConfig.maskIntegrationSecrets. */
    public maskIntegrationSecrets(
        ...args: Parameters<typeof IntegrationConfig.maskIntegrationSecrets>
    ) {
        return IntegrationConfig.maskIntegrationSecrets(...args);
    }

    /** Forwards to IntegrationConfig.mergeIntegrationConfig (the provider form). */
    public mergeIntegrationConfig(
        provider: ChannelProvider,
        publicConfig: unknown,
        secretConfig: unknown
    ) {
        return IntegrationConfig.mergeIntegrationConfig(
            provider,
            publicConfig,
            secretConfig
        );
    }

    /** Forwards to IntegrationConfig.mergeIntegrationConfigPatch. */
    public mergeIntegrationConfigPatch(
        ...args: Parameters<
            typeof IntegrationConfig.mergeIntegrationConfigPatch
        >
    ) {
        return IntegrationConfig.mergeIntegrationConfigPatch(...args);
    }

    /** Forwards to IntegrationConfig.destinationDiffers. */
    public destinationDiffers(
        ...args: Parameters<typeof IntegrationConfig.destinationDiffers>
    ) {
        return IntegrationConfig.destinationDiffers(...args);
    }

    /** Forwards to IntegrationConfig.validateIntegrationConfig. */
    public validateIntegrationConfig(
        ...args: Parameters<typeof IntegrationConfig.validateIntegrationConfig>
    ) {
        return IntegrationConfig.validateIntegrationConfig(...args);
    }
}
