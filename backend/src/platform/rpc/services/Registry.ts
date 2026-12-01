import fsPromises from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';

import {
    ACTION_VARIABLES_META_REGISTRY,
    ACTION_VARIABLES_REGISTRY
} from '../../../types/api/registryNames';
import {tuning} from '../../config';
import {dashboardDefaults} from '../../config/dashboardDefaults';
import {asJsonbParam, callMethod} from '../../database/PostgresProvider';
import * as Observability from '../../observability/Observability';
import {BoundedMap} from '../../shared/services/boundedMap';
import {getLogger} from '../../shared/services/logging/logger';
import {withTimeout} from '../../shared/services/withTimeout';
import {readActor} from '../types/actionActor';

// ── In-memory caches ──────────────────────────────────────────────────
// Bounded so a multi-tenant SaaS instance does not leak cache entries
// forever. LRU evicts oldest; TTL is a safety net for missed invalidation.
const FILE_CACHE_MAX = 64;
const DB_RESULT_CACHE_MAX = 10_000;
const DB_RESULT_CACHE_TTL_MS = 5 * 60 * 1000;

interface DashboardActionRecord {
    id: string;
    name: string;
    type: 'action';
    actions: Array<Record<string, any>>;
    icon?: string;
    createdBy?: unknown;
    changedBy?: unknown;
}

// Plain step list when nothing else is stored, so old rows keep their shape.
function actionUdf(
    steps: Array<Record<string, any>>,
    icon: string | undefined,
    createdBy: unknown,
    changedBy: unknown
): unknown {
    if (!icon && !createdBy && !changedBy) return steps;
    return {actions: steps, icon, createdBy, changedBy};
}

function parseDashboardActionSteps(value: unknown): Array<Record<string, any>> {
    let parsed: unknown;
    try {
        parsed = typeof value === 'string' ? JSON.parse(value) : value;
    } catch {
        throw new Error('Invalid actions JSON');
    }
    if (!Array.isArray(parsed)) throw new Error('Invalid actions JSON');
    return parsed as Array<Record<string, any>>;
}

function collectLogicalActionTargets(
    actions: DashboardActionRecord[]
): number[] {
    const ids = new Set<number>();
    const visit = (destination: unknown): void => {
        if (Array.isArray(destination)) {
            for (const item of destination) visit(item);
            return;
        }
        if (Number.isInteger(destination) && Number(destination) > 0) {
            ids.add(Number(destination));
        }
    };
    for (const action of actions) {
        for (const step of action.actions) visit(step.dst);
    }
    return [...ids];
}

function projectActionDestination(
    destination: unknown,
    externalIds: ReadonlyMap<number, string>
): unknown {
    if (Array.isArray(destination)) {
        return destination.map((item) =>
            projectActionDestination(item, externalIds)
        );
    }
    return typeof destination === 'number'
        ? (externalIds.get(destination) ?? destination)
        : destination;
}

function projectActionRecords(
    actions: DashboardActionRecord[],
    externalIds: ReadonlyMap<number, string>
): DashboardActionRecord[] {
    return actions.map((action) => ({
        ...action,
        actions: action.actions.map((step) =>
            Object.hasOwn(step, 'dst')
                ? {
                      ...step,
                      dst: projectActionDestination(step.dst, externalIds)
                  }
                : step
        )
    }));
}

async function projectDashboardActionsForApi(
    actions: DashboardActionRecord[],
    organizationId?: string
): Promise<DashboardActionRecord[]> {
    if (!organizationId) return actions;
    const deviceIds = collectLogicalActionTargets(actions);
    if (deviceIds.length === 0) return actions;
    const {rows} = await callMethod(
        'ui.fn_dashboard_action_target_external_ids',
        {
            p_organization_id: organizationId,
            p_device_ids: deviceIds
        }
    );
    const externalIds = new Map<number, string>();
    for (const row of rows as Array<{
        device_id: number;
        external_id: string;
    }>) {
        externalIds.set(row.device_id, row.external_id);
    }
    return projectActionRecords(actions, externalIds);
}

function cacheKey(cc: string, organizationId?: string): string {
    return organizationId ? `${cc}:${organizationId}` : cc;
}

const actions = {
    // ui.dashboards block removed — see DashboardComponent / DashboardRegistry.
    'ui.menuItems': {
        async fetch() {
            const {rows} = await callMethod('ui.fn_menuitem_fetch', {});
            return rows.map(
                (r: {
                    id: number;
                    name: string;
                    url: string;
                    icon_path: string;
                }) => ({
                    id: r.id.toString(),
                    name: r.name,
                    link: r.url,
                    icon: r.icon_path
                })
            );
        },

        async add({
            name,
            link,
            icon
        }: {
            name: string;
            link: string;
            icon: string;
        }) {
            await callMethod('ui.fn_menuitem_add', {
                p_name: name,
                p_url: link,
                p_icon_path: icon
            });
            return this.fetch();
        },

        async update({
            id,
            name,
            link,
            icon
        }: {
            id: number;
            name: string;
            link: string;
            icon: string;
        }) {
            await callMethod('ui.fn_menuitem_update', {
                p_id: id,
                p_name: name,
                p_url: link,
                p_icon_path: icon
            });
            return this.fetch();
        },

        async remove({link}: {link: string}) {
            await callMethod('ui.fn_menuitem_remove', {p_url: link});
            return this.fetch();
        }
    },
    'ui.config': {
        async fetch() {
            const {rows} = await callMethod('ui.fn_config_fetch', {});
            return rows;
        }
    },

    'ui.dashboardSettings': {
        async fetch({dashboardId}: {dashboardId: number}) {
            const {rows} = await callMethod('ui.fn_dashboard_settings_fetch', {
                p_dashboard_id: dashboardId
            });
            const settings = rows?.[0];
            if (!settings) {
                const d = dashboardDefaults();
                return {
                    dashboardId,
                    tariff: d.tariff,
                    currency: d.currency,
                    defaultRange: d.defaultRange,
                    refreshInterval: d.refreshIntervalMs,
                    enabledMetrics: [...d.enabledMetrics],
                    chartSettings: {}
                };
            }
            return {
                dashboardId,
                tariff: settings.tariff,
                currency: settings.currency,
                defaultRange: settings.default_range,
                refreshInterval: settings.refresh_interval,
                enabledMetrics: settings.enabled_metrics,
                chartSettings: settings.chart_settings
            };
        },

        async update({
            dashboardId,
            tariff,
            currency,
            defaultRange,
            refreshInterval,
            enabledMetrics,
            chartSettings
        }: {
            dashboardId: number;
            tariff?: number;
            currency?: string;
            defaultRange?: string;
            refreshInterval?: number;
            enabledMetrics?: string[];
            chartSettings?: Record<string, any>;
        }) {
            await callMethod('ui.fn_dashboard_settings_update', {
                p_dashboard_id: dashboardId,
                p_tariff: tariff ?? null,
                p_currency: currency ?? null,
                p_default_range: defaultRange ?? null,
                p_refresh_interval: refreshInterval ?? null,
                p_enabled_metrics: enabledMetrics
                    ? JSON.stringify(enabledMetrics)
                    : null,
                p_chart_settings: chartSettings
                    ? JSON.stringify(chartSettings)
                    : null
            });
            return this.fetch({dashboardId});
        }
    },

    'actions.rpc': {
        async fetch(opts?: {organizationId?: string}) {
            const {rows} = await callMethod(
                'ui.fn_dashboard_item_action_fetch',
                {p_organization_id: opts?.organizationId ?? null}
            );
            return rows.map((r: {id: number; name: string; udf: any}) => {
                // Support both old format (udf is actions array) and
                // new format (udf is {actions, icon} wrapper)
                const udf = r.udf;
                if (Array.isArray(udf)) {
                    return {
                        id: r.id.toString(),
                        name: r.name,
                        type: 'action' as const,
                        actions: udf
                    };
                }
                const actionSteps = Array.isArray(udf?.actions)
                    ? udf.actions
                    : [];
                return {
                    id: r.id.toString(),
                    name: r.name,
                    type: 'action' as const,
                    actions: actionSteps,
                    icon: udf?.icon ?? undefined,
                    createdBy: readActor(udf?.createdBy),
                    changedBy: readActor(udf?.changedBy)
                };
            });
        },
        async project(
            records: DashboardActionRecord[],
            opts?: {organizationId?: string}
        ) {
            return projectDashboardActionsForApi(records, opts?.organizationId);
        },
        async add({
            organizationId,
            name,
            actions,
            icon,
            createdBy,
            changedBy
        }: {
            organizationId: string;
            name: string;
            actions: any;
            icon?: string;
            createdBy?: unknown;
            changedBy?: unknown;
        }) {
            const parsed = parseDashboardActionSteps(actions);
            const udf = actionUdf(parsed, icon, createdBy, changedBy);
            await callMethod('ui.fn_dashboard_item_action_add', {
                p_organization_id: organizationId,
                p_name: name,
                p_udf: udf
            });
            return this.fetch({organizationId});
        },
        async update({
            organizationId,
            id,
            name,
            actions,
            icon,
            createdBy,
            changedBy
        }: {
            organizationId: string;
            id: number;
            name: string;
            actions: any;
            icon?: string;
            createdBy?: unknown;
            changedBy?: unknown;
        }) {
            const parsed = parseDashboardActionSteps(actions);
            const udf = actionUdf(parsed, icon, createdBy, changedBy);
            await callMethod('ui.fn_dashboard_item_action_update', {
                p_organization_id: organizationId,
                p_id: id,
                p_name: name,
                p_udf: udf
            });
            return this.fetch({organizationId});
        },
        async remove({
            organizationId,
            id
        }: {
            organizationId: string;
            id: number;
        }) {
            await callMethod('ui.fn_dashboard_item_action_remove', {
                p_organization_id: organizationId,
                p_id: id
            });
            return this.fetch({organizationId});
        }
    }
} as Record<string, any>;

// Tenant data kept in PostgreSQL without a cache, so every process reads the
// same rows. The old deployment-wide file is only read once, to adopt it.
const TENANT_REGISTRIES: ReadonlySet<string> = new Set([
    ACTION_VARIABLES_REGISTRY,
    ACTION_VARIABLES_META_REGISTRY
]);

function tenantParams(name: string, organizationId: string | undefined) {
    if (!organizationId) {
        throw new Error(`Registry '${name}' needs an organization`);
    }
    return {p_organization_id: organizationId, p_registry: name};
}

async function getTenantRegistry(
    name: string,
    organizationId: string | undefined
): Promise<Record<string, unknown>> {
    const {rows} = await callMethod(
        'organization.fn_action_variable_list',
        tenantParams(name, organizationId)
    );
    return Object.fromEntries(
        (rows as Array<{key: string; value: unknown}>).map((row) => [
            row.key,
            row.value
        ])
    );
}

export const REGISTRY_FOLDER = path.join(__dirname, '../../../../cfg/registry');
const UNSAFE_REGISTRY_PATH_CHARS = /[:/\\]/g;

function getRegistryPath(name: string) {
    const safe = name.replace(UNSAFE_REGISTRY_PATH_CHARS, '_');
    return path.join(REGISTRY_FOLDER, `${safe}.json`);
}

async function readRegistryContents(registryPath: string) {
    try {
        return await fsPromises.readFile(registryPath, 'utf-8');
    } catch (error) {
        if (
            error instanceof Error &&
            'code' in error &&
            error.code === 'ENOENT'
        ) {
            return undefined;
        }
        throw error;
    }
}

/** What Registry offers its takers. */
export interface RegistryContract
    extends Pick<
        Registry,
        | 'invalidateDbCache'
        | 'mutateRegistry'
        | 'addToRegistry'
        | 'removeFromRegistry'
        | 'getFromRegistry'
        | 'getRegistryKeys'
        | 'getAll'
        | 'adoptLegacyActionVariables'
        | 'setFileRegistryForTests'
        | 'warmCache'
    > {}

@Injectable()
export class Registry implements RegistryContract {
    private readonly logger = getLogger('registry');
    private readonly fileCache = new BoundedMap<string, Record<string, any>>({
        maxSize: FILE_CACHE_MAX
    });
    private readonly fileRegistryWriteQueues = new Map<string, Promise<void>>();
    // Keyed by "<registry>.<key>" for org-independent actions, or
    // "<registry>.<key>:<organizationId>" for org-scoped fetches. The org
    // suffix prevents one tenant's data leaking into the next tenant's read.
    private readonly dbResultCache = new BoundedMap<string, any>({
        maxSize: DB_RESULT_CACHE_MAX,
        ttlMs: DB_RESULT_CACHE_TTL_MS
    });

    public constructor() {
        Observability.registerModule('registry', {
            stats: () => ({
                fileCacheSize: this.fileCache.size,
                dbCacheSize: this.dbResultCache.size
            }),
            topology: {
                role: 'transform',
                cluster: 'ingest',
                zone: 'device_admission',
                upstreams: ['deviceInit'],
                downstreams: [
                    'statusQueue',
                    'wsCommands',
                    'events',
                    'emSync',
                    'shellyEvents'
                ],
                label: 'Registry',
                description: 'Device registry cache',
                route: '/monitoring/services'
            }
        });
    }

    // Cross-module cache invalidation. When organizationId is provided,
    // drops the matching per-tenant entry only. When omitted, drops the
    // legacy un-keyed entry plus every per-tenant entry under that base.
    public invalidateDbCache(key: string, organizationId?: string): void {
        if (organizationId) {
            this.dbResultCache.delete(cacheKey(key, organizationId));
            return;
        }
        this.dbResultCache.delete(key);
        const prefix = `${key}:`;
        for (const k of this.dbResultCache.keys()) {
            if (k.startsWith(prefix)) this.dbResultCache.delete(k);
        }
    }

    private async loadRegistry(name: string): Promise<Record<string, any>> {
        // Check in-memory cache first (avoids disk I/O)
        const cached = this.fileCache.get(name);
        if (cached) return cached;

        const contents = await readRegistryContents(getRegistryPath(name));
        const registry: unknown =
            contents === undefined ? {} : JSON.parse(contents);
        if (
            registry === null ||
            typeof registry !== 'object' ||
            Array.isArray(registry)
        ) {
            throw new TypeError(`Registry '${name}' must contain an object`);
        }
        const record = registry as Record<string, unknown>;
        this.fileCache.set(name, record);
        return record;
    }

    private async saveRegistry(name: string, content: any) {
        const registryPath = getRegistryPath(name);
        const tempPath = `${registryPath}.${process.pid}.${Date.now()}.tmp`;
        await fsPromises.mkdir(REGISTRY_FOLDER, {recursive: true});
        try {
            await fsPromises.writeFile(
                tempPath,
                JSON.stringify(content, undefined, 4),
                'utf-8'
            );
            await fsPromises.rename(tempPath, registryPath);
            this.fileCache.set(name, content);
        } catch (error) {
            await this.deleteRegistryTempFile(tempPath);
            throw error;
        }
    }

    private async deleteRegistryTempFile(tempPath: string): Promise<void> {
        try {
            await fsPromises.unlink(tempPath);
        } catch (error) {
            this.logger.debug(
                'failed to remove temp registry file %s',
                tempPath,
                {err: error}
            );
        }
    }

    private async withFileRegistryWriteLock<T>(
        name: string,
        task: () => Promise<T>
    ): Promise<T> {
        const previous =
            this.fileRegistryWriteQueues.get(name) ?? Promise.resolve();
        let releaseCurrent!: () => void;
        const current = new Promise<void>((resolve) => {
            releaseCurrent = resolve;
        });
        const tail = previous.then(
            () => current,
            () => current
        );
        this.fileRegistryWriteQueues.set(name, tail);

        await this.waitForPreviousRegistryWrite(name, previous);

        try {
            return await task();
        } finally {
            releaseCurrent();
            if (this.fileRegistryWriteQueues.get(name) === tail) {
                this.fileRegistryWriteQueues.delete(name);
            }
        }
    }

    private async waitForPreviousRegistryWrite(
        name: string,
        previous: Promise<void>
    ): Promise<void> {
        try {
            await previous;
        } catch (error) {
            this.logger.debug(
                'previous registry write for %s finished with error before queue continued',
                name,
                {err: error}
            );
        }
    }

    public async mutateRegistry<T>(
        name: string,
        mutator: (draft: Record<string, any>) => T | Promise<T>
    ): Promise<T> {
        return this.withFileRegistryWriteLock(name, async () => {
            const current = await this.loadRegistry(name);
            const draft = JSON.parse(JSON.stringify(current)) as Record<
                string,
                any
            >;
            const result = await mutator(draft);
            await this.saveRegistry(name, draft);
            return result;
        });
    }

    public async addToRegistry(
        name: string,
        key: string,
        value: NonNullable<any>,
        organizationId?: string
    ) {
        if (TENANT_REGISTRIES.has(name)) {
            await callMethod('organization.fn_action_variable_set', {
                ...tenantParams(name, organizationId),
                p_key: key,
                p_value: asJsonbParam(value)
            });
            return;
        }
        const cc: string = `${name}.${key}`;
        if (actions[cc]) {
            const act = actions[cc];
            const ck = cacheKey(cc, organizationId);
            this.dbResultCache.delete(ck);
            const payload = {...value, organizationId};
            const result =
                value.id !== undefined && value.id !== null
                    ? await act.update(payload)
                    : await act.add(payload);
            this.dbResultCache.set(ck, result);
            return result;
        }
        return this.withFileRegistryWriteLock(name, async () => {
            const data = JSON.parse(
                JSON.stringify(await this.loadRegistry(name))
            ) as Record<string, any>;
            data[key] = value;
            await this.saveRegistry(name, data);
            return data;
        });
    }

    public async removeFromRegistry(
        name: string,
        key: string,
        value?: unknown,
        organizationId?: string
    ) {
        if (TENANT_REGISTRIES.has(name)) {
            await callMethod('organization.fn_action_variable_delete', {
                ...tenantParams(name, organizationId),
                p_key: key
            });
            return;
        }
        const cc: string = `${name}.${key}`;

        if (actions[cc]) {
            if (!value) throw new Error('Missing arguments');
            const ck = cacheKey(cc, organizationId);
            this.dbResultCache.delete(ck);
            const payload = {
                ...(value as Record<string, unknown>),
                organizationId
            };
            const rr = await actions[cc].remove(payload);
            this.dbResultCache.set(ck, rr);
            return rr;
        }
        return this.withFileRegistryWriteLock(name, async () => {
            const data = JSON.parse(
                JSON.stringify(await this.loadRegistry(name))
            ) as Record<string, any>;
            delete data[key];
            await this.saveRegistry(name, data);
            return data;
        });
    }

    public async getFromRegistry(
        name: string,
        key: string,
        organizationId?: string
    ) {
        if (TENANT_REGISTRIES.has(name)) {
            const {rows} = await callMethod(
                'organization.fn_action_variable_get',
                {
                    ...tenantParams(name, organizationId),
                    p_key: key
                }
            );
            return rows[0]?.value ?? null;
        }
        const cc: string = `${name}.${key}`;

        if (actions[cc]) {
            const act = actions[cc];
            const ck = cacheKey(cc, organizationId);
            const cached = this.dbResultCache.get(ck);
            if (cached !== undefined) {
                return act.project
                    ? act.project(cached, {organizationId})
                    : cached;
            }
            const rr = await act.fetch({organizationId});
            this.dbResultCache.set(ck, rr);
            return act.project ? act.project(rr, {organizationId}) : rr;
        }
        const data = await this.loadRegistry(name);
        return data[key] ?? null;
    }

    public async getRegistryKeys(name: string, organizationId?: string) {
        return Object.keys(await this.getAll(name, organizationId));
    }

    public async getAll(name: string, organizationId?: string) {
        if (TENANT_REGISTRIES.has(name)) {
            return getTenantRegistry(name, organizationId);
        }
        return await this.loadRegistry(name);
    }

    // A dedicated install's old deployment-wide files belong to its one tenant.
    // Renamed once adopted, so a key the tenant deletes later is not adopted again.
    public async adoptLegacyActionVariables(
        organizationId: string
    ): Promise<number> {
        let adopted = 0;
        for (const name of TENANT_REGISTRIES) {
            const registryPath = getRegistryPath(name);
            const contents = await readRegistryContents(registryPath);
            if (contents === undefined) continue;
            const {rows} = await callMethod(
                'organization.fn_action_variable_adopt',
                {...tenantParams(name, organizationId), p_entries: contents}
            );
            const count: number | null = rows[0]?.adopted ?? null;
            if (count === null) {
                this.logger.warn(
                    'legacy %s left in place: tenant=%s cannot take writes',
                    name,
                    organizationId
                );
                continue;
            }
            await fsPromises
                .rename(registryPath, `${registryPath}.adopted`)
                .catch((error: NodeJS.ErrnoException) => {
                    // Another process on the same volume adopted it first.
                    if (error.code !== 'ENOENT') throw error;
                });
            this.logger.info(
                'adopted %d legacy %s entries for tenant=%s',
                count,
                name,
                organizationId
            );
            adopted += count;
        }
        return adopted;
    }

    public setFileRegistryForTests(
        name: string,
        content: Record<string, any>
    ): () => void {
        const previous = this.fileCache.get(name);
        this.fileCache.set(name, content);
        return () => {
            if (previous === undefined) this.fileCache.delete(name);
            else this.fileCache.set(name, previous);
        };
    }

    /**
     * Pre-warm all DB-backed registry caches on startup.
     * Ensures the first client request is a cache hit (no DB query latency).
     */
    public async warmCache(): Promise<void> {
        for (const key of Object.keys(actions)) {
            // Skip actions whose fetch requires arguments (e.g. dashboardSettings
            // needs a dashboardId) — they are per-record lookups, not global lists.
            if (actions[key].fetch.length > 0) {
                this.logger.debug(
                    'skipping cache warm for %s (fetch requires args)',
                    key
                );
                continue;
            }
            try {
                // Per-step timeout so a single hung registry fetch can't stall boot.
                const result = await withTimeout(
                    () => actions[key].fetch(),
                    tuning.redis.warmCacheStepTimeoutMs,
                    `registry-warm:${key}`
                );
                this.dbResultCache.set(key, result);
                this.logger.info('pre-warmed cache: %s', key);
            } catch (e) {
                this.logger.warn('failed to pre-warm cache for %s', key, {
                    err: e
                });
            }
        }
    }
}
