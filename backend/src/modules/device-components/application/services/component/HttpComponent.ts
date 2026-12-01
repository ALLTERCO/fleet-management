// HTTP.* — outbound HTTP/HTTPS requests from the device.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {HTTP_DESCRIBE} from '../../../../../types/api/http';
import {
    HttpGetParamsSchemaDto,
    HttpPostParamsSchemaDto,
    HttpRequestParamsSchemaDto
} from '../../../../../types/api/http.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

// Strip shellyID from validated params; rest goes verbatim to the device.
function stripShellyID<T extends {shellyID: string}>(
    v: T
): Record<string, unknown> {
    const {shellyID: _shellyID, ...rest} = v;
    return rest as Record<string, unknown>;
}

@Injectable()
export default class HttpComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('http', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return HTTP_DESCRIBE;
    }

    @Component.Expose('GET', {params: HttpGetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async get(v: HttpGetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('HTTP.GET', () =>
            device.sendRPC('HTTP.GET', stripShellyID(v))
        );
    }

    @Component.Expose('POST', {params: HttpPostParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async post(v: HttpPostParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('HTTP.POST', () =>
            device.sendRPC('HTTP.POST', stripShellyID(v))
        );
    }

    @Component.Expose('Request', {params: HttpRequestParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async request(v: HttpRequestParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('HTTP.Request', () =>
            device.sendRPC('HTTP.Request', stripShellyID(v))
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
