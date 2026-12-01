// FM-side decoration store for virtual components on a Shelly host.

import {Injectable} from '@nestjs/common';

import * as postgres from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    VIRTUAL_META_DESCRIBE,
    VIRTUAL_META_SET_PARAMS_SCHEMA,
    type VirtualMetaSetParams
} from '../../../../../types/api/virtual_meta';
import {
    VirtualMetaClearParamsSchemaDto,
    VirtualMetaDeleteParamsSchemaDto,
    VirtualMetaFetchParamsSchemaDto
} from '../../../../../types/api/virtual_meta.params.dto';
import {assertAssetBelongsToOrg} from '../ports/visualAssets.slot';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class VirtualMetaComponent extends Component<any> {
    constructor() {
        super('virtual_meta', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return VIRTUAL_META_DESCRIBE;
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSet(params: unknown, sender: Caller) {
        const v = validateOrThrow<VirtualMetaSetParams>(
            params,
            VIRTUAL_META_SET_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        await assertAssetBelongsToOrg(organizationId, v.imagePath);
        const promotedAt = v.promoted === true ? new Date() : null;
        return postgres.virtualMetaSet(
            {
                organizationId,
                hostShellyId: v.shellyID,
                componentKey: v.componentKey
            },
            {
                glyph: v.glyph,
                color: v.color,
                gradient: v.gradient,
                promotedAt,
                imagePath: v.imagePath,
                measurement: v.measurement
            }
        );
    }

    @Component.Expose('Clear', {params: VirtualMetaClearParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcClear(v: VirtualMetaClearParamsSchemaDto, sender: Caller) {
        const organizationId = requireOrganizationId(sender);
        return postgres.virtualMetaClear(
            {
                organizationId,
                hostShellyId: v.shellyID,
                componentKey: v.componentKey
            },
            {
                clearGlyph: v.clearGlyph,
                clearColor: v.clearColor,
                clearGradient: v.clearGradient,
                clearPromoted: v.clearPromoted,
                clearImage: v.clearImage,
                clearMeasurement: v.clearMeasurement
            }
        );
    }

    @Component.Expose('Delete', {params: VirtualMetaDeleteParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcDelete(v: VirtualMetaDeleteParamsSchemaDto, sender: Caller) {
        const organizationId = requireOrganizationId(sender);
        await postgres.virtualMetaDelete({
            organizationId,
            hostShellyId: v.shellyID,
            componentKey: v.componentKey
        });
        return {};
    }

    @Component.Expose('Fetch', {params: VirtualMetaFetchParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcFetch(v: VirtualMetaFetchParamsSchemaDto, sender: Caller) {
        const organizationId = requireOrganizationId(sender);
        const rows = await postgres.virtualMetaFetch(
            organizationId,
            v.shellyID
        );
        return {items: rows};
    }

    protected override getDefaultConfig() {
        return {};
    }
}
