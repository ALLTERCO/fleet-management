import type {PluginInfo} from '@platform/rpc/types';

export function isPluginInfo(
    pluginInfo: Partial<Record<keyof PluginInfo, unknown>>
): pluginInfo is PluginInfo {
    return (
        typeof pluginInfo === 'object' &&
        typeof pluginInfo.name === 'string' &&
        typeof pluginInfo.version === 'string' &&
        typeof pluginInfo.description === 'string'
    );
}
