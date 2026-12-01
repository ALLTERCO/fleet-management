// The organization module's entry file.

import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {Module} from '@nestjs/common';
import {LoggerFactory} from '@platform/shared/services/logging/loggerFactory';
import {SharedModule} from '@platform/shared/shared.module';

import {OrganizationPermission} from './api/permissions/organization.permission';
import {OrganizationRpc} from './api/rpc/organization.rpc';
import {OrganizationBrandingRpc} from './api/rpc/organizationBranding.rpc';
import {OrganizationJobRpc} from './api/rpc/organizationJob.rpc';
import {OrganizationNamesBootstrap} from './application/services/bootstrapOrgNames';
import {JobsControl} from './application/services/jobs/control';
import {OrganizationModel} from './application/services/organizationModel';
import {setJobsControl} from './application/services/ports/jobsControl.slot';
import {setOrganizationModel} from './application/services/ports/organizationModel.slot';
import {setRuntimeBootstrap} from './application/services/ports/runtimeBootstrap.slot';
import {RuntimeBootstrap} from './application/services/runtimeBootstrap';
import {ORGANIZATION_COMPONENT_LOGGER} from './application/types/organization.tokens';
import {OrganizationFacade} from './public/facade/organization.facade';
import {OrganizationFirmwareJobsFacade} from './public/facade/organization.firmwareJobs.facade';
import {OrganizationIntegrationConfigFacade} from './public/facade/organization.integrationConfig.facade';
import {OrganizationJobsFacade} from './public/facade/organization.jobs.facade';

import type {Provider} from '@nestjs/common';

export {
    BRANDING_RPC,
    JOB_RPC,
    ORGANIZATION_RPC
} from './api/dto/organizationRpc.dto';
export {setOrganizationLifecycleRequests} from './application/services/ports/lifecycleRequests.slot';
export {setOrganizationMcpPolicyCache} from './application/services/ports/mcpPolicyCache.slot';
export {setOrganizationWriteFence} from './application/services/ports/writeFence.slot';
export {OrganizationFacade} from './public/facade/organization.facade';
export {OrganizationFirmwareJobsFacade} from './public/facade/organization.firmwareJobs.facade';
export {OrganizationJobsFacade} from './public/facade/organization.jobs.facade';
export {OrganizationLifecycleRequests} from './public/ports/organization.lifecycleRequests.port';
export {OrganizationMcpPolicyCache} from './public/ports/organization.mcpPolicyCache.port';
export {OrganizationWriteFence} from './public/ports/organization.writeFence.port';

function loggerProvider(token: symbol, category: string): Provider {
    return {
        provide: token,
        useFactory: (loggers: LoggerFactory) => loggers.get(category),
        inject: [LoggerFactory]
    };
}

const PROVIDERS: Provider[] = [
    RuntimeBootstrap,
    {
        provide: 'RUNTIME_BOOTSTRAP_SLOT',
        useFactory: (instance: RuntimeBootstrap) => {
            setRuntimeBootstrap(instance);
        },
        inject: [RuntimeBootstrap]
    },
    JobsControl,
    {
        provide: 'JOBS_CONTROL_SLOT',
        useFactory: (instance: JobsControl) => {
            setJobsControl(instance);
        },
        inject: [JobsControl]
    },
    OrganizationModel,
    {
        provide: 'ORGANIZATION_MODEL_SLOT',
        useFactory: (instance: OrganizationModel) => {
            setOrganizationModel(instance);
        },
        inject: [OrganizationModel]
    },
    OrganizationFacade,
    OrganizationIntegrationConfigFacade,
    OrganizationFirmwareJobsFacade,
    OrganizationJobsFacade,
    OrganizationJobRpc,
    loggerProvider(ORGANIZATION_COMPONENT_LOGGER, 'OrganizationComponent'),
    OrganizationRpc,
    OrganizationNamesBootstrap,
    OrganizationPermission,
    OrganizationBrandingRpc
];

/** Organization's door: exports the facade class; provides the job and organization RPC components. */
@Module({
    imports: [SharedModule, IdentityAccessModule],
    providers: PROVIDERS,
    exports: [
        OrganizationFacade,
        OrganizationFirmwareJobsFacade,
        OrganizationJobsFacade,
        OrganizationIntegrationConfigFacade
    ]
})
export class OrganizationModule {}
