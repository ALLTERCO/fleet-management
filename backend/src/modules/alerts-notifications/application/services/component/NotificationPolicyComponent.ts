import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {NOTIFICATION_POLICY_DESCRIBE} from '../../../../../types/api/notification_policy';
import {
    NotificationPolicyScopeSchemaDto,
    NotificationPolicySetSchemaDto
} from '../../../../../types/api/notification_policy.params.dto';
import {
    canManageOrganizationSettings,
    canReadOrganizationSettings
} from '../../../../identity-access/application/services/component/authzPermissions';
import {IdentityAccessZitadelFacade} from '../../../../identity-access/public/facade/identityAccess.zitadel.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class NotificationPolicyComponent extends Component {
    constructor(private readonly zitadelService: IdentityAccessZitadelFacade) {
        super('notification_policy', {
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
        return NOTIFICATION_POLICY_DESCRIBE;
    }

    @Component.Expose('GetPolicy', {params: NotificationPolicyScopeSchemaDto})
    @Component.CheckPermissions(canReadOrganizationSettings)
    async getPolicy(v: NotificationPolicyScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        return (await this.zitadelService.getNotificationPolicy(orgId)) ?? {};
    }

    @Component.Expose('SetPolicy', {params: NotificationPolicySetSchemaDto})
    @Component.CheckPermissions(canManageOrganizationSettings)
    async setPolicy(v: NotificationPolicySetSchemaDto, sender: Caller) {
        const {orgId: claimed, ...policy} = v;
        const orgId = requireOrganizationId(sender, {organizationId: claimed});
        await this.zitadelService.setNotificationPolicy(orgId, policy);
        return {ok: true};
    }

    @Component.Expose('Reset', {params: NotificationPolicyScopeSchemaDto})
    @Component.CheckPermissions(canManageOrganizationSettings)
    async reset(v: NotificationPolicyScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetNotificationPolicy(orgId);
        return {ok: true};
    }
}
