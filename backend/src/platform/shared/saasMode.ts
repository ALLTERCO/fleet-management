import {type DeploymentMode, runtimeMetadata} from '../config';
import {isSaasDeploymentMode} from '../config/services/configDeploymentMode.service';
import RpcError from '../rpc/types/RpcError';

interface SaasZitadelOrganizationConfig {
    deploymentMode: DeploymentMode;
    platformOrgId?: string;
    tenantOrgId?: string;
}

export function isSaasMode(): boolean {
    return isSaasDeploymentMode(runtimeMetadata.deploymentMode);
}

export function requireSaasMode(feature?: string): void {
    if (isSaasMode()) return;
    throw RpcError.Unavailable(
        feature ?? 'SaaS-only feature',
        'Available on shared_saas / dedicated_saas builds only.'
    );
}

export function validateSaasZitadelOrganizationConfig({
    deploymentMode,
    platformOrgId,
    tenantOrgId
}: SaasZitadelOrganizationConfig): void {
    if (deploymentMode === 'oss') return;
    if (platformOrgId && tenantOrgId) {
        // Provider support authority needs an org apart from the customer's.
        if (platformOrgId === tenantOrgId) {
            throw Object.assign(
                new Error(
                    'FM_PLATFORM_ORG_ID must differ from FM_CLIENT_ORG_ID in SaaS mode.'
                ),
                {code: 'SAAS_PLATFORM_ORG_IS_TENANT_ORG'}
            );
        }
        return;
    }
    if (!tenantOrgId) {
        throw new Error(
            'FM_CLIENT_ORG_ID is required in SaaS mode for tenant pinning.'
        );
    }
    throw new Error(
        'FM_PLATFORM_ORG_ID is required in SaaS mode for provider support authority.'
    );
}

interface DevModeConfig {
    devMode: boolean;
    deploymentMode: DeploymentMode;
    platformOrgId?: string;
    tenantOrgId?: string;
}

// Dev mode treats every tenant admin as the operator and allows local sign-in,
// so it may run only where there is one organization and no SaaS customer.
export function validateDevModeConfig({
    devMode,
    deploymentMode,
    platformOrgId,
    tenantOrgId
}: DevModeConfig): void {
    if (!devMode) return;
    if (isSaasDeploymentMode(deploymentMode)) {
        throw new Error('FM_DEV_MODE is not allowed in SaaS mode.');
    }
    if ((platformOrgId || tenantOrgId) && platformOrgId !== tenantOrgId) {
        throw new Error(
            'FM_DEV_MODE is not allowed with FM_PLATFORM_ORG_ID and FM_CLIENT_ORG_ID set to different organizations.'
        );
    }
}
