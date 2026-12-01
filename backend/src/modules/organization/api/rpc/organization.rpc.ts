import {
    ORGANIZATION_DESCRIBE,
    ORGANIZATION_GET_PROFILE_PARAMS,
    ORGANIZATION_SET_PROFILE_PARAMS,
    type OrganizationDefaults,
    type OrganizationProfile,
    type OrganizationProfilePatch,
    type OrganizationScopeModel
} from '@contracts/organization';
import {
    OrganizationGetDefaultsParamsDto,
    OrganizationGetScopeModelParamsDto
} from '@contracts/organization.params.dto';
import {Inject} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    buildOrganizationScopeModel,
    getOrganizationProfile,
    readOrganizationProfile,
    writeOrganizationProfile
} from '../../application/services/organizationModel';
import {
    assignDeletionOwner as lifecycleAssignDeletionOwner,
    cancelDeletionRequest as lifecycleCancelDeletionRequest,
    getDeletionEligibility as lifecycleGetDeletionEligibility,
    getOrganizationExport as lifecycleGetOrganizationExport,
    listDeletionRequests as lifecycleListDeletionRequests,
    requestDeletion as lifecycleRequestDeletion,
    requestOrganizationExport as lifecycleRequestOrganizationExport,
    transferDeletionOwner as lifecycleTransferDeletionOwner
} from '../../application/services/ports/lifecycleRequests.slot';
import {ORGANIZATION_COMPONENT_LOGGER} from '../../application/types/organization.tokens';
import {OrganizationLifecycleUnwiredError} from '../../application/types/organizationLifecycleUnwired.error';
import {
    ORGANIZATION_DEFAULT_LOCALE,
    ORGANIZATION_DEFAULT_TIMEZONE
} from '../../application/utils/organizationModel.util';
import {ORGANIZATION_RPC} from '../dto/organizationRpc.dto';
import {ORGANIZATION_PERMISSION} from '../permissions/organizationRpc.permission';
import {assertValidProfilePatch} from './organizationProfileValidation.rpc';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';

/** organization.* RPC methods: check the call, hand the work to the lifecycle requests and the profile model. */
@RpcController({name: ORGANIZATION_RPC.namespace, viewerVisible: true})
export class OrganizationRpc {
    public constructor(
        @Inject(ORGANIZATION_COMPONENT_LOGGER)
        private readonly profileLogger: Logger
    ) {}

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.Describe)
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return ORGANIZATION_DESCRIBE;
    }

    /** A lifecycle call made before organization-lifecycle is wired answers OperationFailed on the wire. */
    private static unwiredAsRpc<T>(call: Promise<T>): Promise<T> {
        return call.catch((error: unknown) => {
            throw error instanceof OrganizationLifecycleUnwiredError
                ? RpcError.OperationFailed(error.operation)
                : error;
        });
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.RequestExport)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async requestExport(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleRequestOrganizationExport(params, sender)
        );
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.GetExport)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async getExport(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleGetOrganizationExport(params, sender)
        );
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.GetDeletionEligibility)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async getDeletionEligibility(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleGetDeletionEligibility(params, sender)
        );
    }

    @RpcMethod(ORGANIZATION_RPC.method.AssignDeletionOwner)
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public async assignDeletionOwner(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleAssignDeletionOwner(params, sender)
        );
    }

    @RpcMethod(ORGANIZATION_RPC.method.TransferDeletionOwner)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async transferDeletionOwner(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleTransferDeletionOwner(params, sender)
        );
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.RequestDeletion)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async requestDeletion(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleRequestDeletion(params, sender)
        );
    }

    @RpcMethod(ORGANIZATION_RPC.method.ListDeletionRequests)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async listDeletionRequests(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleListDeletionRequests(params, sender)
        );
    }

    @RpcMethod(ORGANIZATION_RPC.method.CancelDeletionRequest)
    @RequirePermission(ORGANIZATION_PERMISSION.manageSettings)
    public async cancelDeletionRequest(params: unknown, sender: Caller) {
        return OrganizationRpc.unwiredAsRpc(
            lifecycleCancelDeletionRequest(params, sender)
        );
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.GetProfile)
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public async getProfile(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationProfile> {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            ORGANIZATION_GET_PROFILE_PARAMS
        );
        const orgId = requireOrganizationId(sender);
        return await getOrganizationProfile(orgId);
    }

    @RpcMethod(ORGANIZATION_RPC.method.SetProfile)
    @RequirePermission(ORGANIZATION_PERMISSION.updateOrganizations)
    public async setProfile(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationProfile> {
        const p = validateOrThrow<{
            patch: OrganizationProfilePatch;
        }>(params, ORGANIZATION_SET_PROFILE_PARAMS);
        const orgId = requireOrganizationId(sender);
        const patch = p.patch ?? {};
        assertValidProfilePatch(patch);
        try {
            const profile = await writeOrganizationProfile(orgId, patch);
            if (!profile)
                throw RpcError.OperationFailed('organization setProfile');
            return profile;
        } catch (err: unknown) {
            if (err instanceof RpcError) throw err;
            this.profileLogger.error('organization setProfile failed', {err});
            throw RpcError.OperationFailed('organization setProfile', err);
        }
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.GetDefaults, {
        params: OrganizationGetDefaultsParamsDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public async getDefaults(
        _params: OrganizationGetDefaultsParamsDto,
        sender: Caller
    ): Promise<OrganizationDefaults> {
        const orgId = requireOrganizationId(sender);
        const existing = await readOrganizationProfile(orgId);
        return {
            timezoneDefault:
                existing?.timezoneDefault ?? ORGANIZATION_DEFAULT_TIMEZONE,
            localeDefault:
                existing?.localeDefault ?? ORGANIZATION_DEFAULT_LOCALE
        };
    }

    @NoRecord()
    @RpcMethod(ORGANIZATION_RPC.method.GetScopeModel, {
        params: OrganizationGetScopeModelParamsDto
    })
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public async getScopeModel(
        _params: OrganizationGetScopeModelParamsDto
    ): Promise<OrganizationScopeModel> {
        return buildOrganizationScopeModel();
    }
}
