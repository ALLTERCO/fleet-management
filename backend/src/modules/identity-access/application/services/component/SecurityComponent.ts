import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {SECURITY_DESCRIBE} from '../../../../../types/api/security';
import {
    SecurityPutHttpServerCaBundleParamsSchemaDto,
    SecurityPutHttpServerCertParamsSchemaDto,
    SecurityPutHttpServerKeyParamsSchemaDto,
    SecurityPutTlsClientCertParamsSchemaDto,
    SecurityPutTlsClientKeyParamsSchemaDto,
    SecurityPutUserCaParamsSchemaDto
} from '../../../../../types/api/security.params.dto';
import {getDeviceOrThrow, wrapDeviceRpc} from '../ports/deviceAdmin.slot';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class SecurityComponent extends Component<any> {
    constructor() {
        super('security', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SECURITY_DESCRIBE;
    }

    @Component.Expose('PutUserCA', {params: SecurityPutUserCaParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putUserCA(v: SecurityPutUserCaParamsSchemaDto) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutUserCA', () =>
            device.sendRPC('Shelly.PutUserCA', {data: v.data, append: v.append})
        );
    }

    @Component.Expose('PutTLSClientCert', {
        params: SecurityPutTlsClientCertParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putTLSClientCert(v: SecurityPutTlsClientCertParamsSchemaDto) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutTLSClientCert', () =>
            device.sendRPC('Shelly.PutTLSClientCert', {
                data: v.data,
                append: v.append
            })
        );
    }

    @Component.Expose('PutTLSClientKey', {
        params: SecurityPutTlsClientKeyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putTLSClientKey(v: SecurityPutTlsClientKeyParamsSchemaDto) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutTLSClientKey', () =>
            device.sendRPC('Shelly.PutTLSClientKey', {
                data: v.data,
                append: v.append
            })
        );
    }

    @Component.Expose('PutHTTPServerCert', {
        params: SecurityPutHttpServerCertParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putHTTPServerCert(v: SecurityPutHttpServerCertParamsSchemaDto) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutHTTPServerCert', () =>
            device.sendRPC('Shelly.PutHTTPServerCert', {
                data: v.data,
                append: v.append
            })
        );
    }

    @Component.Expose('PutHTTPServerKey', {
        params: SecurityPutHttpServerKeyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putHTTPServerKey(v: SecurityPutHttpServerKeyParamsSchemaDto) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutHTTPServerKey', () =>
            device.sendRPC('Shelly.PutHTTPServerKey', {
                data: v.data,
                append: v.append
            })
        );
    }

    @Component.Expose('PutHTTPServerCABundle', {
        params: SecurityPutHttpServerCaBundleParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async putHTTPServerCABundle(
        v: SecurityPutHttpServerCaBundleParamsSchemaDto
    ) {
        const device = getDeviceOrThrow(v.shellyID);
        return wrapDeviceRpc('Security.PutHTTPServerCABundle', () =>
            device.sendRPC('Shelly.PutHTTPServerCABundle', {
                data: v.data,
                append: v.append
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
