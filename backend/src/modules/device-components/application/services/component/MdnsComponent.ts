import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {MDNS_DESCRIBE} from '../../../../../types/api/mdns';
import {DeviceConnectionMdnsFacade} from '../../../../device-connection/public/facade/deviceConnection.mdns.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

export interface MdnsComponentConfig {
    enable: boolean;
}

@Injectable()
export default class MdnsComponent extends Component<MdnsComponentConfig> {
    constructor(private readonly mdns: DeviceConnectionMdnsFacade) {
        super('mdns', {viewer_visible: true, auto_apply_config: false});
        // The saved config may start mdns, so it is applied once this.mdns is set.
        this.setConfig(this.config, true);
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MDNS_DESCRIBE;
    }

    override getStatus(_params?: any) {
        return {
            running: this.mdns.started()
        };
    }

    protected override checkConfigKey(key: string, value: any): boolean {
        switch (key) {
            case 'enable':
                return typeof value === 'boolean';
            default:
                return super.checkConfigKey(key, value);
        }
    }

    protected override applyConfigKey(
        key: string,
        value: any,
        config: MdnsComponentConfig
    ): void {
        switch (key) {
            case 'enable':
                if (value && !this.mdns.started()) {
                    this.mdns.start();
                } else if (!value && this.mdns.started()) {
                    this.mdns.stop();
                }
                super.applyConfigKey(key, value, config);
                break;
            default:
                super.applyConfigKey(key, value, config);
                break;
        }
    }

    protected override getDefaultConfig() {
        return {
            enable: false
        };
    }
}
