import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

import rc from 'rc';

import {getLogger, type LoggingConfig} from '../shared/services/logging/logger';
import websocketAppender from '../shared/websocketAppender';
import {isDevMode, setRcDevMode} from './devMode';
import {envBool, envStr, takeEnvRejections} from './envReader';
import {getJwtToken} from './jwtSecret';
import {LINKED_SCHEMAS, MIGRATION_DIRS} from './migrationLayout';
import {CFG_FOLDER, PLUGINS_FOLDER, STATIC_FOLDER} from './paths';
import {
    describeAtRestSecretsMisconfiguration,
    describeSecretsMisconfiguration,
    describeSecretsWarnings
} from './secrets';
import {
    observabilityEnabledFromEnv,
    storageConnectionFromEnv
} from './services/configRuntimeEnv.service';
import {runtimeMetadata} from './services/configRuntimeMetadata.service';
// Tuning lives in ./tuning so lean modules can read defaults without
// pulling this barrel (which bootstraps configRc + plugin loader + runtime
// metadata and otherwise creates import cycles).
import {tuning} from './tuning';
import {redactSecretsForLog} from './utils/configRedact.util';
import {
    WEB_DEFAULT_HTTPS_CRT,
    WEB_DEFAULT_HTTPS_KEY,
    WEB_DEFAULT_PORT_SSL
} from './utils/configWebDefaults.util';

import type {ZitadelIntrospectionOptions} from 'passport-zitadel';

export {isDevMode} from './devMode';
export {
    CFG_FOLDER,
    PLUGINS_FOLDER,
    STATIC_FOLDER
} from './paths';
export {runtimeMetadata} from './services/configRuntimeMetadata.service';
export {type TuningConfig, tuning} from './tuning';
export {redactSecretsForLog} from './utils/configRedact.util';

export type {
    DeploymentMode,
    RuntimeMetadataConfig
} from './services/configRuntimeMetadata.service';

const logger = getLogger('config');

export interface ServiceAccountConfig {
    userId: string;
    token: string;
}

export interface BackendOidcConfig extends ZitadelIntrospectionOptions {
    apiBaseUrl?: string;
    userinfoEndpoint?: string;
    /** PAT for a service user — enables Management API access (user metadata) */
    serviceToken?: string;
}

export interface config_rc_t {
    organizationDeletionJournal?: {bucket: string; deploymentId: string};
    oidc?: {
        backend: BackendOidcConfig;
        frontend: any;
    };
    serviceAccounts?: {
        nodered?: ServiceAccountConfig;
        alexa?: ServiceAccountConfig;
        grafana?: ServiceAccountConfig;
    };
    graphs?: {
        grafana: {endpoint: string};
    };
    components: {
        group?: Record<string, object>;
        mail?: Record<string, object>;
        mdns?: Record<string, object>;
        storage?: Record<string, object>;
        user?: Record<string, object>;
        web?: {
            relativeClientPath: string;
            port: number;
            port_ssl: number;
            https_crt: string;
            https_key: string;
            jwt_token: string;
        };
    };
    internalStorage?: {
        connection: {
            host: string;
            port?: number;
            user: string;
            max?: number;
            password?: string;
            database: string;
            connectionTimeoutMillis?: number;
            idleTimeoutMillis?: number;
            min?: number;
            maxLifetimeSeconds?: number;
            allowExitOnIdle?: boolean;
            statement_timeout?: number;
        };
        schema: string;
        migrationMode?: 'run' | 'verify';
        cwd: string[];
        link: any;
    };
    observability?: boolean;
    'wipe-components': boolean;
    'dev-mode': boolean;
    'root-user'?: {
        username: string;
        password: string;
    };
    logger: LoggingConfig;
}

export const configRc: config_rc_t = rc<config_rc_t>('fleet-manager', {
    observability: observabilityEnabledFromEnv(),
    'wipe-components': false,
    'dev-mode': false,
    logger: {
        appenders: {
            console: {type: 'console'},
            websocket: {type: websocketAppender}
        },
        categories: {
            default: {
                appenders: ['console', 'websocket'],
                level: envStr('LOG_LEVEL', 'info')
            }
        }
    },
    internalStorage: {
        connection: {
            ...storageConnectionFromEnv(),
            max: tuning.db.poolMax,
            connectionTimeoutMillis: tuning.db.connectionTimeoutMs,
            idleTimeoutMillis: tuning.db.idleTimeoutMs,
            min: tuning.db.poolMin,
            maxLifetimeSeconds: tuning.db.maxLifetimeSeconds,
            allowExitOnIdle: true
        },
        schema: 'migration',
        cwd: [...MIGRATION_DIRS],
        link: {schemas: [...LINKED_SCHEMAS]}
    },
    components: {
        web: {
            port: tuning.http.fmPort,
            port_ssl: WEB_DEFAULT_PORT_SSL,
            https_crt: WEB_DEFAULT_HTTPS_CRT,
            https_key: WEB_DEFAULT_HTTPS_KEY,
            jwt_token: getJwtToken(),
            relativeClientPath: '../../../../frontend/dist'
        }
    }
});

// Make sure all folders are present
const REQUIRED_FOLDERS = ['node-red', 'components', 'registry', 'grafana'];
export async function bootstrapFs() {
    return Promise.all(
        REQUIRED_FOLDERS.map(async (f) => {
            try {
                const folderPath = path.join(__dirname, '../../../cfg', f);
                if (!fs.existsSync(folderPath))
                    await fsPromises.mkdir(folderPath);
            } catch (e) {
                logger.error('%s', e);
            }
        })
    );
}

setRcDevMode(!!configRc['dev-mode']);

export const DEV_MODE = isDevMode();

// Called from main() so test imports don't trigger boot-time logging.
export function logBootConfig(): void {
    logger.info(
        'RC Config',
        JSON.stringify(redactSecretsForLog(configRc), null, 4)
    );
    logger.info('Tuning Config', JSON.stringify(redactSecretsForLog(tuning)));
    logger.info('Runtime Metadata', JSON.stringify(runtimeMetadata));
    for (const msg of takeEnvRejections()) logger.warn('ENV %s', msg);
}

export function wipeComponentsIfRequested(): void {
    if (!configRc['wipe-components']) return;
    logger.warn('Wipe components flag set to TRUE, resetting everything');

    const componentsDir = path.join(CFG_FOLDER, 'components');
    if (!fs.existsSync(componentsDir)) {
        logger.warn('DELETED 0 configs ');
        return;
    }
    let count = 0;
    for (const file of fs.readdirSync(componentsDir)) {
        if (file.startsWith('.')) continue;
        fs.rmSync(path.join(componentsDir, file));
        count++;
    }
    logger.warn('DELETED %s configs ', count);
}

export function logDevModeBannerIfActive(): void {
    if (!DEV_MODE) return;
    logger.warn('='.repeat(60));
    logger.warn('STARTING IN DEV MODE - LOCAL AUTHENTICATION ENABLED');
    logger.warn('Zitadel authentication is DISABLED');
    logger.warn('Users are authenticated via local database');
    logger.warn('='.repeat(60));
    logger.warn('CFG_FOLDER=%s', CFG_FOLDER);
    logger.warn('STATIC_FOLDER=%s', STATIC_FOLDER);
    logger.warn('PLUGINS_FOLDER=%s', PLUGINS_FOLDER);
}

// Dev tolerates the default JWT secret and no OIDC, but not missing at-rest
// keys: `deploy.sh up --env dev` generates and persists them, a bare backend
// start does not, and the failure would otherwise surface only when a
// channel secret is saved.
function failIfAtRestSecretsMissingInDev(): void {
    const fatal = describeAtRestSecretsMisconfiguration();
    if (fatal.length === 0) return;
    logger.error('='.repeat(60));
    for (const msg of fatal) logger.error(msg);
    logger.error(
        'Start dev through ./deploy/deploy.sh up --env dev (keys are generated once into deploy/state/.env), or set both variables in the backend environment.'
    );
    logger.error('='.repeat(60));
    throw new Error(
        'Dev boot without at-rest encryption keys — refusing to start'
    );
}

export function warnIfInsecureProduction(): void {
    if (DEV_MODE) {
        failIfAtRestSecretsMissingInDev();
        return;
    }
    // Secret checks live in config/secrets.ts — single source for the rules.
    const jwtFromConfig = configRc?.components?.web?.jwt_token;
    const fatal = describeSecretsMisconfiguration(jwtFromConfig);
    if (!configRc?.oidc?.backend) {
        fatal.push(
            'oidc.backend is not configured — Zitadel introspection cannot run. Set OIDC config or FM_DEV_MODE=true for local-only deploys.'
        );
    }
    if (fatal.length > 0) {
        logger.error('='.repeat(60));
        for (const msg of fatal) logger.error(msg);
        logger.error('Set both in deploy/env/<env>.env and redeploy.');
        logger.error('='.repeat(60));
        throw new Error('Insecure non-dev configuration — refusing to start');
    }
    for (const warning of describeSecretsWarnings(jwtFromConfig)) {
        logger.warn(warning);
    }
    if (!configRc.internalStorage?.connection.password) {
        logger.warn(
            'WARNING: Database password is not set — database has no password protection.'
        );
    }
}

/**
 * Check if Zitadel OIDC is properly configured
 */
// Env gate: opt-in for self-hosted / on-prem L2 device discovery.
export function mdnsEnabled(): boolean {
    return envBool('FM_MDNS_ENABLED', false);
}

// Strict mode: any plugin init failure aborts boot.
export function requireAllPlugins(): boolean {
    return envBool('FM_REQUIRE_ALL_PLUGINS', false);
}

// Graceful exit on unhandled rejection / uncaught exception.
// Default OFF: a stray uncaughtException/unhandledRejection (e.g. one report's
// stream 'error') must not take the whole multi-tenant process down — it is
// logged + counted instead (see the app boot handlers). Set FM_EXIT_ON_FATAL_ERRORS
// =true to restore fail-fast (e.g. under an orchestrator that auto-restarts).
export function exitOnFatalErrors(): boolean {
    return envBool('FM_EXIT_ON_FATAL_ERRORS', false);
}

export function isZitadelConfigured(): boolean {
    const backend = configRc?.oidc?.backend;
    if (!backend) return false;

    // Check for authority and authorization config
    return !!(
        backend.authority &&
        backend.authorization &&
        (backend.authorization.type === 'basic' ||
            backend.authorization.type === 'jwt-profile')
    );
}
