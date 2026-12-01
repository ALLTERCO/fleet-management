// LoginText namespace — per-language UI strings on every login screen.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {LOGIN_TEXT_DESCRIBE} from '../../../../../types/api/login_text';
import {
    LoginTextGetDefaultSchemaDto,
    LoginTextScopeSchemaDto,
    LoginTextSetSchemaDto
} from '../../../../../types/api/login_text.params.dto';
import {ZitadelService} from '../zitadel/ZitadelService';
import {
    canManageIdentityInstanceSettings,
    canReadIdentityInstanceSettings
} from './authzPermissions';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class LoginTextComponent extends Component {
    constructor(private readonly zitadelService: ZitadelService) {
        super('login_text', {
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
        return LOGIN_TEXT_DESCRIBE;
    }

    @Component.Expose('GetText', {params: LoginTextScopeSchemaDto})
    @Component.CheckPermissions(canReadIdentityInstanceSettings)
    async getText(v: LoginTextScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        return (
            (await this.zitadelService.getLoginText(orgId, v.language)) ?? {}
        );
    }

    @Component.Expose('GetDefault', {params: LoginTextGetDefaultSchemaDto})
    @Component.CheckPermissions(canReadIdentityInstanceSettings)
    async getDefault(v: LoginTextGetDefaultSchemaDto) {
        return (
            (await this.zitadelService.getLoginTextDefault(v.language)) ?? {}
        );
    }

    @Component.Expose('SetText', {params: LoginTextSetSchemaDto})
    @Component.CheckPermissions(canManageIdentityInstanceSettings)
    async setText(v: LoginTextSetSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.setLoginText(orgId, v.language, v.text);
        return {ok: true};
    }

    @Component.Expose('Reset', {params: LoginTextScopeSchemaDto})
    @Component.CheckPermissions(canManageIdentityInstanceSettings)
    async reset(v: LoginTextScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetLoginText(orgId, v.language);
        return {ok: true};
    }
}
