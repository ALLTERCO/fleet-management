// MessageText namespace — per-language email/SMS templates per Zitadel message type.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {MESSAGE_TEXT_DESCRIBE} from '../../../../../types/api/message_text';
import {
    MessageTextGetDefaultSchemaDto,
    MessageTextScopeSchemaDto,
    MessageTextSetSchemaDto
} from '../../../../../types/api/message_text.params.dto';
import {
    canManageOrganizationSettings,
    canReadOrganizationSettings
} from '../../../../identity-access/application/services/component/authzPermissions';
import {IdentityAccessZitadelFacade} from '../../../../identity-access/public/facade/identityAccess.zitadel.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class MessageTextComponent extends Component {
    constructor(private readonly zitadelService: IdentityAccessZitadelFacade) {
        super('message_text', {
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
        return MESSAGE_TEXT_DESCRIBE;
    }

    @Component.Expose('GetText', {params: MessageTextScopeSchemaDto})
    @Component.CheckPermissions(canReadOrganizationSettings)
    async getText(v: MessageTextScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        return (
            (await this.zitadelService.getMessageText(
                orgId,
                v.type,
                v.language
            )) ?? {}
        );
    }

    @Component.Expose('GetDefault', {params: MessageTextGetDefaultSchemaDto})
    @Component.CheckPermissions(canReadOrganizationSettings)
    async getDefault(v: MessageTextGetDefaultSchemaDto) {
        return (
            (await this.zitadelService.getMessageTextDefault(
                v.type,
                v.language
            )) ?? {}
        );
    }

    @Component.Expose('SetText', {params: MessageTextSetSchemaDto})
    @Component.CheckPermissions(canManageOrganizationSettings)
    async setText(v: MessageTextSetSchemaDto, sender: Caller) {
        const {orgId: claimed, type, language, ...body} = v;
        const orgId = requireOrganizationId(sender, {organizationId: claimed});
        await this.zitadelService.setMessageText(orgId, type, language, body);
        return {ok: true};
    }

    @Component.Expose('Reset', {params: MessageTextScopeSchemaDto})
    @Component.CheckPermissions(canManageOrganizationSettings)
    async reset(v: MessageTextScopeSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, {organizationId: v.orgId});
        await this.zitadelService.resetMessageText(orgId, v.type, v.language);
        return {ok: true};
    }
}
