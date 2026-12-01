import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import Component from '@platform/rpc/component/Component';

interface PluginComponentConfig {
    name: string;
    enable: boolean;
}

// What turns a plugin on and off; the loader passes itself, so this component does not import the loader.
interface PluginSwitch {
    enablePlugin(name: string): Promise<unknown>;
    disablePlugin(name: string): Promise<unknown>;
}

export class PluginComponent extends Component<PluginComponentConfig> {
    private pluginName: string;
    private readonly plugins: PluginSwitch;

    constructor(
        name: string,
        plugins: PluginSwitch,
        private readonly identityAccess: IdentityAccessFacade
    ) {
        super(`plugin:${name}`, {config_base: {name}});
        this.pluginName = name;
        this.plugins = plugins;
        // Plugins are per-instance: enabling is an org-admin action, so re-gate the default setconfig.
        this.addMethod<{config: Partial<PluginComponentConfig>}>(
            'setconfig',
            (params) => this.setConfig(params.config),
            {
                checkPermissions: (sender) =>
                    sender.isTrusted() ||
                    this.identityAccess.hasTenantAdminAuthorityFor(
                        sender,
                        'plugins',
                        'update'
                    )
            }
        );
    }

    protected override checkConfigKey(key: string, value: unknown): boolean {
        switch (key) {
            case 'enable':
                return typeof value === 'boolean';
            case 'name':
                return false;
            default:
                return super.checkConfigKey(key, value);
        }
    }

    protected override async applyConfigKey(
        key: string,
        value: unknown,
        config: Record<string, unknown>,
        init: boolean
    ): Promise<void> {
        if (init) return;
        switch (key) {
            case 'enable': {
                const name = this.pluginName;
                // do not build frontend on boot
                if (value) {
                    await this.plugins.enablePlugin(name);
                } else {
                    await this.plugins.disablePlugin(name);
                }
                super.applyConfigKey(key, value, config, init);

                break;
            }
            case 'name':
                // name cannot be changed
                break;
        }
    }

    protected override getDefaultConfig(): PluginComponentConfig {
        return {name: this.pluginName, enable: false};
    }
}
