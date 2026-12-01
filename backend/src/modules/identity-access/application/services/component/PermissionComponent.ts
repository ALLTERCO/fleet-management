// permission.* — organization administrators and identity policies.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {PERMISSION_DESCRIBE} from '../../../../../types/api/permission';
import {PermissionEmptyParamsDto} from '../../../../../types/api/permission.params.dto';
import {canUsePlatformAdmin} from '../../utils/authz/evaluator';
import {identityDirectory} from '../../utils/identity';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

function assertManagementApi() {
    if (!identityDirectory.isManagementApiAvailable()) {
        throw RpcError.InvalidParams('Zitadel Management API not available');
    }
}

@Injectable()
export default class PermissionComponent extends Component {
    constructor() {
        super('permission', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: true
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PERMISSION_DESCRIBE;
    }

    // Provider-support only. The organization is resolved before the provider call.
    @Component.NoAudit
    @Component.Expose('ListAdministrators', {params: PermissionEmptyParamsDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async listAdministrators(
        _params: PermissionEmptyParamsDto,
        sender: Caller
    ) {
        assertManagementApi();
        const organizationId = requireOrganizationId(sender);
        const items =
            await identityDirectory.listOrganizationAdministrators(
                organizationId
            );
        return {
            items,
            total: items.length,
            limit: 0,
            offset: 0,
            has_more: false
        };
    }

    // Instance-level Zitadel policy — provider support only.
    @Component.NoAudit
    @Component.Expose('GetIdentityPolicies', {params: PermissionEmptyParamsDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async getIdentityPolicies(_params: PermissionEmptyParamsDto) {
        assertManagementApi();
        return await identityDirectory.getIdentityPolicies();
    }
}
