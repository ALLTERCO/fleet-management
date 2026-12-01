import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {RESTRICTIONS_DESCRIBE} from '../../../../../types/api/restrictions';
import {
    RestrictionsGetSchemaDto,
    RestrictionsSetSchemaDto
} from '../../../../../types/api/restrictions.params.dto';
import {canUsePlatformAdmin} from '../../utils/authz/evaluator';
import {ZitadelService} from '../zitadel/ZitadelService';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class RestrictionsComponent extends Component {
    constructor(private readonly zitadelService: ZitadelService) {
        super('restrictions', {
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
        return RESTRICTIONS_DESCRIBE;
    }

    @Component.Expose('Get', {params: RestrictionsGetSchemaDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async get(_params: RestrictionsGetSchemaDto) {
        return (await this.zitadelService.getRestrictions()) ?? {};
    }

    @Component.Expose('Set', {params: RestrictionsSetSchemaDto})
    @Component.CheckPermissions(canUsePlatformAdmin)
    async set(v: RestrictionsSetSchemaDto) {
        const body: {
            disallowPublicOrgRegistration?: boolean;
            allowedLanguages?: {list: string[]};
        } = {};
        if (typeof v.disallowPublicOrgRegistration === 'boolean') {
            body.disallowPublicOrgRegistration =
                v.disallowPublicOrgRegistration;
        }
        if (Array.isArray(v.allowedLanguages)) {
            body.allowedLanguages = {list: v.allowedLanguages};
        }
        await this.zitadelService.setRestrictions(body);
        return {ok: true};
    }
}
