import {internalCaller} from '@platform/rpc/callerFactory';
import Component from '@platform/rpc/component/Component';
import RpcError from '@platform/rpc/types/RpcError';

import type {ComponentName} from '@contracts/permissions';
import type {Caller} from '@platform/rpc/Caller';

export class PluginGeneratedComponent extends Component {
    private readonly pluginId: string;

    constructor(
        name: string,
        methods: Map<
            string,
            (params: unknown, sender: Caller) => Promise<unknown>
        >,
        pluginId?: string
    ) {
        super(name, {
            set_config_methods: false,
            auto_apply_config: false
        });
        this.pluginId = pluginId ?? name.toLowerCase();
        // appends methods
        for (const [name, exec] of methods.entries()) {
            this.addMethod(name.toLowerCase(), exec);
        }
    }

    /** Map plugin components to the 'plugins' permission: reads need plugins.read, writes plugins.update/create. */
    protected override getComponentName(): ComponentName | null {
        return 'plugins';
    }

    /** Plugin name is the item ID for scoped checks, giving per-plugin access via plugins.scope = 'SELECTED'. */
    protected override extractItemId(
        _params?: unknown
    ): string | number | undefined {
        return this.pluginId;
    }

    override async getConfig(_params?: unknown) {
        if (this.methods.has('getconfig')) {
            return this.call(internalCaller(), 'getconfig');
        }
        return {};
    }

    override async getStatus(_params?: unknown) {
        if (this.methods.has('getstatus')) {
            return this.call(internalCaller(), 'getstatus');
        }
        return {};
    }

    override async setConfig(config: Record<string, unknown>) {
        if (!this.methods.has('setconfig')) {
            throw RpcError.MethodNotFound();
        }
        return this.call(internalCaller(), 'setconfig', config);
    }

    protected override getDefaultConfig(): Record<string, unknown> {
        return {};
    }
}
