// Privacy namespace — ToS / privacy / support / help links per org.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    PRIVACY_DESCRIBE,
    PRIVACY_SET_POLICY_PARAMS_SCHEMA,
    type PrivacySetPolicyParams
} from '../../../../../types/api/privacy';
import {PrivacyScopeParamsSchemaDto} from '../../../../../types/api/privacy.params.dto';
import {ZitadelService} from '../zitadel/ZitadelService';
import {
    canManageOrganizationSettings,
    canReadOrganizationSettings
} from './authzPermissions';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class PrivacyComponent extends Component {
    constructor(private readonly zitadelService: ZitadelService) {
        super('privacy', {set_config_methods: false, auto_apply_config: false});
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return PRIVACY_DESCRIBE;
    }

    @Component.Expose('GetPolicy', {params: PrivacyScopeParamsSchemaDto})
    @Component.CheckPermissions(canReadOrganizationSettings)
    async getPolicy(v: PrivacyScopeParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        return (await this.zitadelService.getPrivacyPolicy(orgId)) ?? {};
    }

    @Component.Expose('SetPolicy')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async setPolicy(params: unknown, sender: Caller) {
        const v = validateOrThrow<PrivacySetPolicyParams>(
            params,
            PRIVACY_SET_POLICY_PARAMS_SCHEMA
        );
        const {orgId: claimed, ...policy} = v;
        const orgId = requireOrganizationId(sender, {organizationId: claimed});
        await this.zitadelService.setPrivacyPolicy(orgId, policy);
        return {ok: true};
    }

    @Component.Expose('Reset', {params: PrivacyScopeParamsSchemaDto})
    @Component.CheckPermissions(canManageOrganizationSettings)
    async reset(v: PrivacyScopeParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetPrivacyPolicy(orgId);
        return {ok: true};
    }
}
