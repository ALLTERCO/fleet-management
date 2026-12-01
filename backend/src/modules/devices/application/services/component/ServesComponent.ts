import {Injectable} from '@nestjs/common';

import {incrementLabeledCounter} from '../../../../../platform/observability/Observability';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {SERVES_DESCRIBE} from '../../../../../types/api/serves';
import {
    ServesGetParamsSchemaDto,
    ServesListParamsSchemaDto,
    ServesSetParamsSchemaDto,
    ServesUnsetParamsSchemaDto
} from '../../../../../types/api/serves.params.dto';
import {
    getServesLink,
    listServesLinks,
    setServesLinks,
    unsetServesLinks
} from '../../../adapters/repositories/servesRepository';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ServesComponent extends Component {
    constructor() {
        super('serves', {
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
        return SERVES_DESCRIBE;
    }

    @Component.Expose('Set', {params: ServesSetParamsSchemaDto})
    @Component.CrudPermission('devices', 'update')
    async set(p: ServesSetParamsSchemaDto, sender: Caller) {
        const links = await setServesLinks(
            requireOrganizationId(sender, {}),
            p
        );
        incrementLabeledCounter('serves_created', {
            relation: p.relation ?? 'serves:serves'
        });
        return {items: links};
    }

    @Component.Expose('Unset', {params: ServesUnsetParamsSchemaDto})
    @Component.CrudPermission('devices', 'update')
    async unset(p: ServesUnsetParamsSchemaDto, sender: Caller) {
        return {
            deleted: await unsetServesLinks(
                requireOrganizationId(sender, {}),
                p
            )
        };
    }

    @Component.Expose('List', {params: ServesListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read')
    async list(p: ServesListParamsSchemaDto, sender: Caller) {
        return {
            items: await listServesLinks(requireOrganizationId(sender, {}), p)
        };
    }

    @Component.Expose('Get', {params: ServesGetParamsSchemaDto})
    @Component.CrudPermission('devices', 'read')
    async get(p: ServesGetParamsSchemaDto, sender: Caller) {
        const link = await getServesLink(requireOrganizationId(sender, {}), p);
        if (!link) throw RpcError.NotFound('serves link', '');
        return link;
    }
}
