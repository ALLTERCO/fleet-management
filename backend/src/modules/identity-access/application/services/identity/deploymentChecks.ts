import {Injectable} from '@nestjs/common';

import {runtimeMetadata} from '../../../../../platform/config';
import {isDevMode} from '../../../../../platform/config/devMode';
import {
    isSaasMode,
    validateDevModeConfig,
    validateSaasZitadelOrganizationConfig
} from '../../../../../platform/shared/saasMode';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {getDeploymentTopology} from '../../utils/identity';

import type {ZitadelService} from '../zitadel/ZitadelService';

/** What boot asks of the deployment checks; DeploymentChecks implements it. */
export interface DeploymentChecksPort {
    assertSaasZitadelOrganizationsConfigured(): void;
    assertDevModeAllowed(): void;
    assertSaasZitadelManagementApiConfigured(
        zitadelService: ZitadelService
    ): void;
}

/** The boot-time checks of the deployment mode and Zitadel configuration. */
@Injectable()
export class DeploymentChecks implements DeploymentChecksPort {
    private readonly logger = getLogger('saas-mode');

    public assertSaasZitadelOrganizationsConfigured(): void {
        const topology = getDeploymentTopology();
        const platformOrgId = topology.platformOrgId;
        const tenantOrgId = topology.clientOrgId;
        if (platformOrgId) {
            this.logger.info(
                'provider support org id configured: %s...',
                platformOrgId.slice(0, 8)
            );
        }
        validateSaasZitadelOrganizationConfig({
            deploymentMode: runtimeMetadata.deploymentMode,
            platformOrgId,
            tenantOrgId
        });
    }

    public assertDevModeAllowed(): void {
        const topology = getDeploymentTopology();
        validateDevModeConfig({
            devMode: isDevMode(),
            deploymentMode: runtimeMetadata.deploymentMode,
            platformOrgId: topology.platformOrgId,
            tenantOrgId: topology.clientOrgId
        });
    }

    public assertSaasZitadelManagementApiConfigured(
        zitadelService: ZitadelService
    ): void {
        if (!isSaasMode()) return;
        if (zitadelService.isManagementApiAvailable()) return;
        throw new Error(
            'Zitadel Management API auth is required in SaaS mode for provider support authority.'
        );
    }
}
