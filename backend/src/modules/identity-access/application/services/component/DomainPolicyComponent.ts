import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {DOMAIN_POLICY_DESCRIBE} from '../../../../../types/api/domain_policy';
import {
    DomainPolicyGetInstanceSchemaDto,
    DomainPolicyInstanceSetSchemaDto,
    DomainPolicyScopeSchemaDto,
    DomainPolicySetSchemaDto
} from '../../../../../types/api/domain_policy.params.dto';
import {canUsePlatformAdmin} from '../../utils/authz/evaluator';
import {ZitadelService} from '../zitadel/ZitadelService';
import {
    canManageIdentityInstanceSettings,
    canReadOrganizationSettings
} from './authzPermissions';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class DomainPolicyComponent extends Component {
    constructor(private readonly zitadelService: ZitadelService) {
        super('domain_policy', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DOMAIN_POLICY_DESCRIBE;
    }

    @Component.Expose('GetPolicy', {params: DomainPolicyScopeSchemaDto})
    @Component.CheckPermissions(canReadOrganizationSettings)
    async getPolicy(v: DomainPolicyScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        return (await this.zitadelService.getDomainPolicy(orgId)) ?? {};
    }

    @Component.Expose('SetPolicy', {params: DomainPolicySetSchemaDto})
    @Component.CheckPermissions(canManageIdentityInstanceSettings)
    async setPolicy(v: DomainPolicySetSchemaDto, sender: Caller) {
        const {orgId: claimed, ...policy} = v;
        const orgId = requireOrganizationId(sender, {organizationId: claimed});
        await this.zitadelService.setDomainPolicy(orgId, policy);
        return {ok: true};
    }

    @Component.Expose('Reset', {params: DomainPolicyScopeSchemaDto})
    @Component.CheckPermissions(canManageIdentityInstanceSettings)
    async reset(v: DomainPolicyScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetDomainPolicy(orgId);
        return {ok: true};
    }

    // GetInstance / SetInstance touch Zitadel instance state — provider support only.
    @Component.Expose('GetInstance', {params: DomainPolicyGetInstanceSchemaDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async getInstance(_params: DomainPolicyGetInstanceSchemaDto) {
        return (await this.zitadelService.getInstanceDomainPolicy()) ?? {};
    }

    @Component.Expose('SetInstance', {params: DomainPolicyInstanceSetSchemaDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async setInstance(v: DomainPolicyInstanceSetSchemaDto) {
        await this.zitadelService.setInstanceDomainPolicy(v);
        return {ok: true};
    }
}
