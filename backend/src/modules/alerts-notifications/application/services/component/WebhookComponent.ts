// Device-side Webhook.* — outbound HTTP webhooks managed per device.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {WEBHOOK_DESCRIBE} from '../../../../../types/api/webhook';
import {
    WebhookCreateParamsSchemaDto,
    WebhookDeleteAllParamsSchemaDto,
    WebhookDeleteParamsSchemaDto,
    WebhookListAllSupportedParamsSchemaDto,
    WebhookListParamsSchemaDto,
    WebhookListSupportedParamsSchemaDto,
    WebhookUpdateParamsSchemaDto
} from '../../../../../types/api/webhook.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

// Strip shellyID from validated params; rest goes verbatim to the device.
function devicePayload<T extends {shellyID: string}>(
    v: T
): Record<string, unknown> {
    const {shellyID: _shellyID, ...rest} = v;
    return rest as Record<string, unknown>;
}

@Injectable()
export default class WebhookComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('webhook', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return WEBHOOK_DESCRIBE;
    }

    @Component.Expose('List', {params: WebhookListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async list(v: WebhookListParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.List', () =>
            device.sendRPC('Webhook.List', {})
        );
    }

    @Component.Expose('ListSupported', {
        params: WebhookListSupportedParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listSupported(v: WebhookListSupportedParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.ListSupported', () =>
            device.sendRPC('Webhook.ListSupported', {})
        );
    }

    @Component.Expose('ListAllSupported', {
        params: WebhookListAllSupportedParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listAllSupported(v: WebhookListAllSupportedParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.ListAllSupported', () =>
            device.sendRPC('Webhook.ListAllSupported', {offset: v.offset})
        );
    }

    @Component.Expose('Create', {params: WebhookCreateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async create(v: WebhookCreateParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.Create', () =>
            device.sendRPC('Webhook.Create', devicePayload(v))
        );
    }

    @Component.Expose('Update', {params: WebhookUpdateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async update(v: WebhookUpdateParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.Update', () =>
            device.sendRPC('Webhook.Update', devicePayload(v))
        );
    }

    @Component.Expose('Delete', {params: WebhookDeleteParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async delete(v: WebhookDeleteParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.Delete', () =>
            device.sendRPC('Webhook.Delete', {id: v.id})
        );
    }

    @Component.Expose('DeleteAll', {params: WebhookDeleteAllParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteAll(v: WebhookDeleteAllParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Webhook.DeleteAll', () =>
            device.sendRPC('Webhook.DeleteAll', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
