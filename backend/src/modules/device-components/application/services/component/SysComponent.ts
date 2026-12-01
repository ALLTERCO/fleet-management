// Sys.* — device-side system (not to be confused with SystemComponent,
// which serves the fleet-manager's server-side System.* API).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    SYS_DESCRIBE,
    SYS_SET_TIME_PARAMS_SCHEMA,
    type SysSetTimeParams
} from '../../../../../types/api/sys';
import {
    SysGetConfigParamsSchemaDto,
    SysGetStatusParamsSchemaDto,
    SysRestoreSettingsParamsSchemaDto,
    SysSetConfigParamsSchemaDto,
    SysSetDebugConfigParamsSchemaDto
} from '../../../../../types/api/sys.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class SysComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('sys', {
            set_config_methods: false,
            auto_apply_config: false,
            // Sys.mdx → Notifications. All notification-only.
            events: [
                {
                    event: 'ota_begin',
                    attrs: [
                        {name: 'msg', type: 'string', desc: 'Stage message'}
                    ]
                },
                {
                    event: 'ota_progress',
                    attrs: [
                        {name: 'msg', type: 'string', desc: 'Stage message'},
                        {
                            name: 'progress_percent',
                            type: 'number',
                            desc: 'Percent complete'
                        }
                    ]
                },
                {
                    event: 'ota_success',
                    attrs: [
                        {name: 'msg', type: 'string', desc: 'Stage message'}
                    ]
                },
                {
                    event: 'ota_error',
                    attrs: [
                        {name: 'msg', type: 'string', desc: 'Stage message'}
                    ]
                },
                {event: 'sleep'},
                {
                    event: 'scheduled_restart',
                    attrs: [
                        {
                            name: 'time_ms',
                            type: 'number',
                            desc: 'ms until reboot'
                        }
                    ]
                },
                {
                    event: 'component_added',
                    attrs: [
                        {
                            name: 'target',
                            type: 'string',
                            desc: 'Component key (e.g. script:1)'
                        },
                        {
                            name: 'restart_required',
                            type: 'boolean',
                            desc: 'Device restart required to apply'
                        },
                        {
                            name: 'cfg_rev',
                            type: 'number',
                            desc: 'Config revision after add'
                        }
                    ]
                },
                {
                    event: 'component_removed',
                    attrs: [
                        {
                            name: 'target',
                            type: 'string',
                            desc: 'Component key (e.g. script:1)'
                        },
                        {
                            name: 'restart_required',
                            type: 'boolean',
                            desc: 'Device restart required to apply'
                        },
                        {
                            name: 'cfg_rev',
                            type: 'number',
                            desc: 'Config revision after remove'
                        }
                    ]
                },
                {event: 'sys_btn_down'},
                {event: 'sys_btn_up'},
                {event: 'sys_btn_push'},
                {event: 'provision_pending'},
                {event: 'provision_confirmed'},
                {event: 'provision_complete'},
                {event: 'provision_locked'}
            ]
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SYS_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: SysSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: SysSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.SetConfig', () =>
            device.sendRPC('Sys.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: SysGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: SysGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.GetConfig', () =>
            device.sendRPC('Sys.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: SysGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: SysGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.GetStatus', () =>
            device.sendRPC('Sys.GetStatus', {})
        );
    }

    @Component.Expose('SetTime')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setTime(params: unknown) {
        const v = validateOrThrow<SysSetTimeParams>(
            params,
            SYS_SET_TIME_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.SetTime', () =>
            device.sendRPC('Sys.SetTime', {
                time: v.time,
                timezone: v.timezone
            })
        );
    }

    @Component.Expose('GetInternalTemperatures', {
        params: SysGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getInternalTemperatures(v: SysGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.GetInternalTemperatures', () =>
            device.sendRPC('Sys.GetInternalTemperatures', {})
        );
    }

    @Component.Expose('ListDebugComponents', {
        params: SysGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listDebugComponents(v: SysGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.ListDebugComponents', () =>
            device.sendRPC('Sys.ListDebugComponents', {})
        );
    }

    @Component.Expose('DownloadSettings', {params: SysGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async downloadSettings(v: SysGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.DownloadSettings', () =>
            device.sendRPC('Sys.DownloadSettings', {})
        );
    }

    @Component.Expose('RestoreSettings', {
        params: SysRestoreSettingsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async restoreSettings(v: SysRestoreSettingsParamsSchemaDto) {
        const payload: Record<string, unknown> = {filename: v.filename};
        if (v.etag !== undefined) payload.etag = v.etag;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.RestoreSettings', () =>
            device.sendRPC('Sys.RestoreSettings', payload)
        );
    }

    @Component.Expose('SetDebugConfig', {
        params: SysSetDebugConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setDebugConfig(v: SysSetDebugConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.SetDebugConfig', () =>
            device.sendRPC('Sys.SetDebugConfig', {config: v.config})
        );
    }

    @Component.Expose('RestartApplication', {
        params: SysGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async restartApplication(v: SysGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Sys.RestartApplication', () =>
            device.sendRPC('Sys.RestartApplication', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
