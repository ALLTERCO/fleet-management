import {
    CHANNEL_PROVIDER_CONFIG_SCHEMAS,
    type ChannelProvider
} from '@contracts/channel';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

type JsonRecord = Record<string, unknown>;
type HeaderSecret = {index: number; name: string; value: string};

export const SECRET_PATHS: Record<ChannelProvider, string[]> = {
    email_smtp: [
        'auth.pass',
        'auth.clientSecret',
        'auth.refreshToken',
        'dkim.privateKey'
    ],
    generic_webhook: ['signingSecret'],
    slack_webhook: ['url'],
    teams_workflow_webhook: ['url'],
    telegram_bot: ['botToken'],
    push_fcm: ['token'],
    sms_twilio: [],
    voice_twilio: [],
    webhook_signed: ['signingSecret']
};

// Repointing a channel drops these secrets so the new destination cannot collect them.
const DESTINATION_SECRETS: Partial<
    Record<ChannelProvider, {destination: string[]; secrets: string[]}>
> = {
    email_smtp: {
        destination: [
            'preset',
            'host',
            'port',
            'secure',
            'tls.minVersion',
            'tls.rejectUnauthorized'
        ],
        secrets: ['auth']
    },
    generic_webhook: {
        destination: ['url'],
        secrets: ['signingSecret', 'headerSecrets']
    },
    webhook_signed: {
        destination: ['url'],
        secrets: ['signingSecret', 'headerSecrets']
    }
};

export const HEADER_SECRET_PROVIDERS: ReadonlySet<ChannelProvider> = new Set([
    'generic_webhook',
    'webhook_signed'
]);

// One predicate for every place that splits, merges or redacts header secrets.
function hasHeaderSecrets(provider: ChannelProvider): boolean {
    return HEADER_SECRET_PROVIDERS.has(provider);
}

function isPlainObject(value: unknown): value is JsonRecord {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cloneRecord(value: unknown): JsonRecord {
    if (!isPlainObject(value)) return {};
    return structuredClone(value);
}

function cloneArray(value: unknown): unknown[] {
    return Array.isArray(value) ? structuredClone(value) : [];
}

function withoutKey(source: JsonRecord, key: string): JsonRecord {
    const result: JsonRecord = {};
    for (const [entryKey, value] of Object.entries(source)) {
        if (entryKey !== key) result[entryKey] = value;
    }
    return result;
}

function getAtPath(source: JsonRecord, path: string): unknown {
    let current: unknown = source;
    for (const part of path.split('.')) {
        if (!isPlainObject(current) || !(part in current)) return undefined;
        current = current[part];
    }
    return current;
}

function setAtPath(target: JsonRecord, path: string, value: unknown): void {
    const parts = path.split('.');
    let current: JsonRecord = target;
    for (const part of parts.slice(0, -1)) {
        const next = current[part];
        if (!isPlainObject(next)) {
            current[part] = {};
        }
        current = current[part] as JsonRecord;
    }
    current[parts.at(-1)!] = value;
}

function deleteAtPath(target: JsonRecord, path: string): void {
    const parts = path.split('.');
    const trail: JsonRecord[] = [target];
    let current: JsonRecord = target;

    for (const part of parts.slice(0, -1)) {
        const next = current[part];
        if (!isPlainObject(next)) return;
        current = next;
        trail.push(current);
    }

    delete current[parts.at(-1)!];

    for (let index = parts.length - 2; index >= 0; index--) {
        const parent = trail[index];
        const key = parts[index];
        const child = parent[key];
        if (isPlainObject(child) && Object.keys(child).length === 0) {
            delete parent[key];
            continue;
        }
        break;
    }
}

function deepMerge(base: JsonRecord, patch: JsonRecord): JsonRecord {
    const result = cloneRecord(base);
    for (const [key, value] of Object.entries(patch)) {
        if (isPlainObject(value) && isPlainObject(result[key])) {
            result[key] = deepMerge(result[key] as JsonRecord, value);
            continue;
        }
        result[key] = structuredClone(value);
    }
    return result;
}

function readHeaderSecrets(secretConfig: JsonRecord): HeaderSecret[] {
    return cloneArray(secretConfig.headerSecrets).filter(
        (item): item is HeaderSecret =>
            isPlainObject(item) &&
            Number.isInteger(item.index) &&
            typeof item.name === 'string' &&
            typeof item.value === 'string'
    );
}

function splitHeaderSecrets(
    publicConfig: JsonRecord,
    secretConfig: JsonRecord
): void {
    const headers = cloneArray(publicConfig.headers);
    const headerSecrets: HeaderSecret[] = [];
    const publicHeaders = headers.map((raw, index) => {
        if (!isPlainObject(raw)) return raw;
        const header = cloneRecord(raw);
        if (
            header.secret === true &&
            typeof header.name === 'string' &&
            typeof header.value === 'string'
        ) {
            headerSecrets.push({
                index,
                name: header.name,
                value: header.value
            });
            return withoutKey(header, 'value');
        }
        return header;
    });
    if (headers.length > 0) publicConfig.headers = publicHeaders;
    if (headerSecrets.length > 0) secretConfig.headerSecrets = headerSecrets;
}

function mergeHeaderSecrets(
    publicConfig: JsonRecord,
    secretConfig: JsonRecord
): JsonRecord {
    const merged = withoutKey(
        deepMerge(publicConfig, secretConfig),
        'headerSecrets'
    );

    const headers = cloneArray(publicConfig.headers);
    const secrets = readHeaderSecrets(secretConfig);
    if (headers.length === 0 || secrets.length === 0) return merged;

    const byName = new Map<string, HeaderSecret>();
    for (const secret of secrets) {
        if (!byName.has(secret.name)) byName.set(secret.name, secret);
    }

    merged.headers = headers.map((raw, index) => {
        if (!isPlainObject(raw)) return raw;
        const header = cloneRecord(raw);
        if (header.secret !== true || typeof header.name !== 'string') {
            return header;
        }
        const indexed = secrets.find(
            (secret) => secret.index === index && secret.name === header.name
        );
        const named = byName.get(header.name);
        const secret = indexed ?? named;
        if (secret) header.value = secret.value;
        return header;
    });
    return merged;
}

function restoreHeaderSecrets(
    fullConfig: JsonRecord,
    currentSecretConfig: unknown
): JsonRecord {
    const headers = cloneArray(fullConfig.headers);
    const secrets = readHeaderSecrets(cloneRecord(currentSecretConfig));
    if (headers.length === 0 || secrets.length === 0) return fullConfig;

    const restored = cloneRecord(fullConfig);
    const byName = new Map<string, HeaderSecret>();
    for (const secret of secrets) {
        if (!byName.has(secret.name)) byName.set(secret.name, secret);
    }

    restored.headers = headers.map((raw, index) => {
        if (!isPlainObject(raw)) return raw;
        const header = cloneRecord(raw);
        if (
            header.secret !== true ||
            header.value !== undefined ||
            typeof header.name !== 'string'
        ) {
            return header;
        }
        const indexed = secrets.find(
            (secret) => secret.index === index && secret.name === header.name
        );
        const secret = indexed ?? byName.get(header.name);
        if (secret) header.value = secret.value;
        return header;
    });
    return restored;
}

// API read-path marker for secret fields (Datadog / OWASP convention).
export const SECRET_FIELD_REDACTION_MARKER = '[REDACTED]';

// Read path: fills the marker into secret headers stripped at write time; the adapter path uses merge.
export function redactSecretHeadersForResponse(
    provider: ChannelProvider,
    publicConfig: unknown
): JsonRecord {
    const clone = cloneRecord(publicConfig);
    if (!hasHeaderSecrets(provider)) return clone;
    const headers = cloneArray(clone.headers);
    if (headers.length === 0) return clone;
    clone.headers = headers.map((raw) => {
        if (!isPlainObject(raw)) return raw;
        const header = cloneRecord(raw);
        if (header.secret === true) {
            header.value = SECRET_FIELD_REDACTION_MARKER;
        }
        return header;
    });
    return clone;
}

export function splitIntegrationConfig(
    provider: ChannelProvider,
    config: unknown
): {
    publicConfig: JsonRecord;
    secretConfig: JsonRecord;
    hasSecretFields: boolean;
} {
    const publicConfig = cloneRecord(config);
    const secretConfig: JsonRecord = {};

    for (const path of SECRET_PATHS[provider]) {
        const value = getAtPath(publicConfig, path);
        if (value === undefined) continue;
        setAtPath(secretConfig, path, value);
        deleteAtPath(publicConfig, path);
    }
    if (hasHeaderSecrets(provider)) {
        splitHeaderSecrets(publicConfig, secretConfig);
    }

    return {
        publicConfig,
        secretConfig,
        hasSecretFields: Object.keys(secretConfig).length > 0
    };
}

// One constant mask for every stored secret: no part of the value is shown.
const SECRET_MASK = '••••••••';

/** Which secret paths hold a value, each shown as the constant mask. */
export function maskIntegrationSecrets(
    provider: ChannelProvider,
    secretConfig: unknown
): Record<string, string> {
    const stored = cloneRecord(secretConfig);
    const masked: Record<string, string> = {};
    for (const path of SECRET_PATHS[provider]) {
        const value = getAtPath(stored, path);
        if (typeof value !== 'string' || value.length === 0) continue;
        masked[path] = SECRET_MASK;
    }
    return masked;
}

export function mergeIntegrationConfig(
    provider: ChannelProvider,
    publicConfig: unknown,
    secretConfig: unknown
): JsonRecord;
export function mergeIntegrationConfig(
    publicConfig: unknown,
    secretConfig: unknown
): JsonRecord;
export function mergeIntegrationConfig(
    providerOrPublicConfig: ChannelProvider | unknown,
    publicOrSecretConfig?: unknown,
    secretConfigInput?: unknown
): JsonRecord {
    if (
        typeof providerOrPublicConfig === 'string' &&
        providerOrPublicConfig in SECRET_PATHS
    ) {
        const provider = providerOrPublicConfig as ChannelProvider;
        const publicConfig = cloneRecord(publicOrSecretConfig);
        const secretConfig = cloneRecord(secretConfigInput);
        if (hasHeaderSecrets(provider)) {
            return mergeHeaderSecrets(publicConfig, secretConfig);
        }
        return deepMerge(publicConfig, secretConfig);
    }
    return deepMerge(
        cloneRecord(providerOrPublicConfig),
        cloneRecord(publicOrSecretConfig)
    );
}

export function mergeIntegrationConfigPatch(
    provider: ChannelProvider,
    currentPublicConfig: unknown,
    currentSecretConfig: unknown,
    patchConfig: unknown
): {
    publicConfig: JsonRecord;
    secretConfig: JsonRecord;
    fullConfig: JsonRecord;
    hasSecretFields: boolean;
} {
    const patch = withoutMarkerHeaderValues(provider, cloneRecord(patchConfig));
    let currentPublic = cloneRecord(currentPublicConfig);
    let keptSecretConfig = secretsKeptAfterPatch({
        provider,
        currentPublic,
        currentSecret: cloneRecord(currentSecretConfig),
        patch
    });
    if (hasHeaderSecrets(provider)) {
        // A clear value follows an unchanged destination only.
        if (destinationMoves(provider, currentPublic, patch)) {
            currentPublic = blankSecretHeaderValues(currentPublic);
        } else {
            keptSecretConfig = withLegacyHeaderSecrets(
                keptSecretConfig,
                currentPublic
            );
        }
    }
    const currentFullConfig = mergeIntegrationConfig(
        provider,
        currentPublic,
        keptSecretConfig
    );
    let fullConfig = deepMerge(currentFullConfig, patch);
    if (hasHeaderSecrets(provider)) {
        fullConfig = restoreHeaderSecrets(fullConfig, keptSecretConfig);
        requireSecretHeaderValues(fullConfig);
    }

    validateOrThrow(fullConfig, CHANNEL_PROVIDER_CONFIG_SCHEMAS[provider]);
    const split = splitIntegrationConfig(provider, fullConfig);

    return {
        ...split,
        fullConfig
    };
}

function secretsKeptAfterPatch({
    provider,
    currentPublic,
    currentSecret,
    patch
}: {
    provider: ChannelProvider;
    currentPublic: JsonRecord;
    currentSecret: JsonRecord;
    patch: JsonRecord;
}): JsonRecord {
    const bound = DESTINATION_SECRETS[provider];
    if (!bound || !destinationMoves(provider, currentPublic, patch)) {
        return currentSecret;
    }
    const kept = cloneRecord(currentSecret);
    for (const path of bound.secrets) deleteAtPath(kept, path);
    return kept;
}

// A secret header with no value would be skipped silently by the adapters.
function requireSecretHeaderValues(config: JsonRecord): void {
    const fieldErrors = cloneArray(config.headers).flatMap((raw, index) =>
        isPlainObject(raw) &&
        raw.secret === true &&
        (typeof raw.value !== 'string' || raw.value.trim() === '')
            ? [
                  {
                      field: `config.headers.${index}.value`,
                      error: 'Enter the value of this secret header again.',
                      code: 'SecretHeaderValueRequired'
                  }
              ]
            : []
    );
    if (fieldErrors.length > 0) {
        throw RpcError.InvalidParams(
            'A secret header needs a value.',
            fieldErrors
        );
    }
}

function destinationMoves(
    provider: ChannelProvider,
    currentPublic: JsonRecord,
    patch: JsonRecord
): boolean {
    return destinationDiffers({
        provider,
        current: currentPublic,
        next: deepMerge(currentPublic, patch)
    });
}

function blankSecretHeaderValues(publicConfig: JsonRecord): JsonRecord {
    const headers = cloneArray(publicConfig.headers);
    if (headers.length === 0) return publicConfig;
    return {
        ...publicConfig,
        headers: headers.map((raw) =>
            isPlainObject(raw) && raw.secret === true
                ? withoutKey(raw, 'value')
                : raw
        )
    };
}

// Rows written before header secrets were split still hold the value in clear.
function withLegacyHeaderSecrets(
    secretConfig: JsonRecord,
    publicConfig: JsonRecord
): JsonRecord {
    const known = readHeaderSecrets(secretConfig);
    const legacy: HeaderSecret[] = [];
    cloneArray(publicConfig.headers).forEach((raw, index) => {
        if (
            isPlainObject(raw) &&
            raw.secret === true &&
            typeof raw.name === 'string' &&
            typeof raw.value === 'string' &&
            !known.some((s) => s.index === index && s.name === raw.name)
        ) {
            legacy.push({index, name: raw.name, value: raw.value});
        }
    });
    if (legacy.length === 0) return secretConfig;
    return {...secretConfig, headerSecrets: [...known, ...legacy]};
}

function isMarkerHeader(raw: unknown): boolean {
    return (
        isPlainObject(raw) &&
        raw.secret === true &&
        raw.value === SECRET_FIELD_REDACTION_MARKER
    );
}

// The read-path marker sent back in a patch means "keep the stored value".
function withoutMarkerHeaderValues(
    provider: ChannelProvider,
    patch: JsonRecord
): JsonRecord {
    if (!hasHeaderSecrets(provider) || !Array.isArray(patch.headers)) {
        return patch;
    }
    return {
        ...patch,
        headers: patch.headers.map((raw) =>
            isMarkerHeader(raw) ? withoutKey(raw as JsonRecord, 'value') : raw
        )
    };
}

// True when the next config sends a channel's secrets somewhere else.
export function destinationDiffers({
    provider,
    current,
    next
}: {
    provider: ChannelProvider;
    current: unknown;
    next: unknown;
}): boolean {
    const currentRecord = cloneRecord(current);
    const nextRecord = cloneRecord(next);
    return (DESTINATION_SECRETS[provider]?.destination ?? []).some(
        (path) =>
            JSON.stringify(getAtPath(currentRecord, path)) !==
            JSON.stringify(getAtPath(nextRecord, path))
    );
}

export function validateIntegrationConfig(
    provider: ChannelProvider,
    config: unknown
): {
    publicConfig: JsonRecord;
    secretConfig: JsonRecord;
    fullConfig: JsonRecord;
    hasSecretFields: boolean;
} {
    const fullConfig = cloneRecord(config);
    if (
        hasHeaderSecrets(provider) &&
        cloneArray(fullConfig.headers).some(isMarkerHeader)
    ) {
        throw RpcError.InvalidParams(
            'A secret header needs its value on create.'
        );
    }
    if (hasHeaderSecrets(provider)) requireSecretHeaderValues(fullConfig);
    validateOrThrow(fullConfig, CHANNEL_PROVIDER_CONFIG_SCHEMAS[provider]);
    const split = splitIntegrationConfig(provider, fullConfig);
    return {
        ...split,
        fullConfig
    };
}
