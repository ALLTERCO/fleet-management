import {
    fmClientOrgId,
    fmPlatformOrgId,
    zitadelClientProjectId,
    zitadelDefaultOrgId,
    zitadelProjectName
} from '../../../../../platform/config/services/configZitadel.service';

export interface DeploymentTopology {
    rootOrgId?: string;
    platformOrgId?: string;
    clientOrgId?: string;
    deploymentRoleScopeId?: string;
    deploymentRoleScopeName: string;
}

export function getDeploymentTopology(): DeploymentTopology {
    return {
        rootOrgId: zitadelDefaultOrgId(),
        platformOrgId: fmPlatformOrgId(),
        clientOrgId: fmClientOrgId(),
        deploymentRoleScopeId: zitadelClientProjectId(),
        deploymentRoleScopeName: zitadelProjectName()
    };
}
