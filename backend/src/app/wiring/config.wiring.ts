// The config platform area's names the app boot takes at boot. Loading this file loads the config module.

export {
    bootstrapFs,
    configRc,
    DEV_MODE,
    exitOnFatalErrors,
    logBootConfig,
    logDevModeBannerIfActive,
    mdnsEnabled,
    requireAllPlugins,
    tuning,
    warnIfInsecureProduction,
    wipeComponentsIfRequested
} from '../../platform/config';
export {mcpOAuthClientLevels} from '../../platform/config/services/configZitadel.service';
