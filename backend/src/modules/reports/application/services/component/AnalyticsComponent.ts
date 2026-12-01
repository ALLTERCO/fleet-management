// Pre-loads PluginComponent before Component; otherwise extends-TDZ.
import {AttributeWindowParamsSchemaDto} from '../../../../../types/api/analytics.params.dto';
import '../../../../devices/application/services/EventDistributor';

import {Inject, Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {
    ANALYTICS_DESCRIBE,
    type AttributeWindowResult
} from '../../../../../types/api/analytics';
import {
    type AttributeWindowRepo,
    handleAttributeWindow
} from '../analytics/attributeWindowHandler';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

export const ATTRIBUTE_WINDOW_REPO = Symbol('ATTRIBUTE_WINDOW_REPO');

@Injectable()
export default class AnalyticsComponent extends Component {
    constructor(
        @Inject(ATTRIBUTE_WINDOW_REPO)
        private readonly repo: AttributeWindowRepo
    ) {
        super('analytics', {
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
        return ANALYTICS_DESCRIBE;
    }

    @Component.Expose('AttributeWindow', {
        params: AttributeWindowParamsSchemaDto
    })
    @Component.CrudPermission('analytics', 'read')
    @Component.RateLimit('expensive')
    async attributeWindow(
        params: AttributeWindowParamsSchemaDto,
        sender: Caller
    ): Promise<AttributeWindowResult> {
        return handleAttributeWindow(params, sender, this.repo);
    }
}
