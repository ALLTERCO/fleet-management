// The integrations classes the app boot resolves from the Nest context.

import {
    IRLIBRARY_RPC,
    MOBILE_RPC,
    PLUGIN_RPC
} from '../../modules/integrations/integrations.module';

export {PluginLoader} from '../../modules/integrations/application/services/plugins/pluginLoader';
export {Workers} from '../../modules/integrations/application/services/plugins/workers';
export {DeviceGuiOrigin} from '../../modules/integrations/application/services/web/deviceGuiOrigin';

/** The RPC namespaces integrations registers at their own place in the boot order. */
export const INTEGRATIONS_RPC_NAMESPACES = {
    irLibrary: IRLIBRARY_RPC.namespace,
    mobile: MOBILE_RPC.namespace,
    plugin: PLUGIN_RPC.namespace
} as const;
