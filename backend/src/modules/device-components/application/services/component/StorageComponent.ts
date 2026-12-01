import {isDeepStrictEqual} from 'node:util';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import Component from '../../../../../platform/rpc/component/Component';
import {Registry} from '../../../../../platform/rpc/services/Registry';
import {readActor} from '../../../../../platform/rpc/types/actionActor';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    STORAGE_DESCRIBE,
    STORAGE_GETALL_PARAMS,
    STORAGE_KEYS_PARAMS,
    STORAGE_REMOVE_ITEM_PARAMS,
    STORAGE_SET_ITEM_PARAMS
} from '../../../../../types/api/storage';
import {StorageGetItemParamsDto} from '../../../../../types/api/storage.params.dto';
import {AuditFacade} from '../../../../audit/public/facade/audit.facade';
import {DevicesConfigurationProfilesFacade} from '../../../../devices/public/facade/devices.configurationProfiles.facade';
import {DevicesFacade} from '../../../../devices/public/facade/devices.facade';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

export interface StorageComponentConfig {
    enable: boolean;
    items: Record<string, any>;
}

interface StorageSetItemParams {
    registry?: string;
    key: string;
    value: unknown;
    expectedValue?: unknown;
}
interface StorageKeysParams {
    registry?: string;
}
interface StorageRemoveItemParams {
    registry?: string;
    key: string;
    value?: any;
    expectedValue?: unknown;
}

/** A stored registry value that may carry the id and name of a saved entry. */
interface SavedValue {
    id?: number | string | null;
    name?: unknown;
    [key: string]: unknown;
}

/** Permission check for writes; Component runs it with the component as `this`. */
function canWriteAuthenticated(
    this: StorageComponent,
    sender: Caller
): boolean {
    return this.identityAccess.canUseAuthenticatedWrite(sender);
}

@Injectable()
export default class StorageComponent extends Component<StorageComponentConfig> {
    constructor(
        readonly identityAccess: IdentityAccessFacade,
        private readonly audit: AuditFacade,
        private readonly devices: DevicesFacade,
        private readonly configurationProfiles: DevicesConfigurationProfilesFacade,
        private readonly registry: Registry
    ) {
        super('storage', {viewer_visible: true});
    }

    // Known (registry, key) pairs that have an org-scoped DB handler in
    // modules/Registry.actions. Anything else for these registries falls
    // through to global file writes, so we require provider support for
    // arbitrary keys to close the cross-tenant escape.
    #isOrgScopedRegistryKey(registry: string, key: string): boolean {
        const cc = `${registry}.${key}`.toLowerCase();
        return (
            cc === 'ui.menuitems' ||
            cc === 'ui.config' ||
            cc === 'ui.dashboardsettings' ||
            cc === 'actions.rpc'
        );
    }

    // Fleet stamps who made the change; whatever the caller sent is dropped.
    async #withActionProvenance(
        sender: Caller,
        value: Record<string, unknown> | undefined
    ): Promise<Record<string, unknown>> {
        const changedBy = this.audit.actionActor(sender);
        let createdBy: unknown = changedBy;
        if (value?.id !== undefined && value.id !== null) {
            const existing = (await this.registry.getFromRegistry(
                'actions',
                'rpc',
                sender.getOrganizationId()
            )) as Array<{id: unknown; createdBy?: unknown}> | null;
            const before = existing?.find(
                (row) => String(row.id) === String(value.id)
            );
            createdBy = readActor(before?.createdBy);
        }
        return {...value, createdBy, changedBy};
    }

    #checkRegistryWritePermission(
        sender: Caller,
        registry: string,
        key?: string,
        operation: 'create' | 'update' | 'delete' = 'update',
        _itemId?: string | number
    ) {
        const reg = (registry ?? '').toLowerCase();
        const k = (key ?? '').toLowerCase();
        if (reg === 'memory') return;
        // Dashboards live in DB via DashboardComponent — Storage.* file
        // fallback is legacy and would write to global state.
        if (reg === 'dashboards' || k === 'dashboards') {
            if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
                throw RpcError.InvalidRequest(
                    'dashboards: use dashboard.* RPCs; Storage.* fallback is provider-support-only'
                );
            }
            return;
        }
        // Known DB-backed (registry, key) pair → admin baseline.
        if (this.#isOrgScopedRegistryKey(reg, k)) {
            // The actions gate holds the admin shortcut and honours a Deny.
            if (reg === 'actions') {
                if (!sender.hasCrudPermission('actions', operation)) {
                    throw RpcError.InvalidRequest(
                        `No ${operation} permission on actions`
                    );
                }
                return;
            }
            if (this.identityAccess.hasTenantAdminAuthority(sender)) return;
            if (reg === 'ui') {
                throw RpcError.PermissionDenied(sender.isAuthenticated());
            }
            return;
        }
        // Configuration profiles are selected by their registry key.
        if (reg === 'configs') {
            if (!key) throw RpcError.InvalidParams('config key required');
            this.configurationProfiles.requireConfigurationProfileAccess(
                sender,
                key,
                operation
            );
            return;
        }
        // Variables registry: tenant rows, admin-managed via the
        // actions resource (matches Variables.Set/Delete RPC contract).
        if (reg === 'action-variables' || reg === 'action-variables-meta') {
            if (!sender.hasCrudPermission('actions', operation)) {
                throw RpcError.InvalidRequest(
                    `No ${operation} permission on action variables`
                );
            }
            return;
        }
        // Any other (registry, key) — including actions.<not-rpc> and
        // arbitrary ui.<unknown> — falls through to a global file write.
        // provider support only.
        if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
            throw RpcError.InvalidRequest(
                `No write permission on registry '${reg}' key '${k || '(none)'}'`
            );
        }
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return STORAGE_DESCRIBE;
    }

    @Component.Expose('SetItem')
    @Component.CheckPermissions(canWriteAuthenticated)
    async setItem(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<StorageSetItemParams>(
            rawParams,
            STORAGE_SET_ITEM_PARAMS
        );
        const registry = (params.registry ?? 'memory').toLowerCase();
        if (registry === 'configs') {
            await this.registry.mutateRegistry(registry, (draft) => {
                const current = Object.hasOwn(draft, params.key)
                    ? draft[params.key]
                    : null;
                this.#checkRegistryWritePermission(
                    sender,
                    registry,
                    params.key,
                    current === null ? 'create' : 'update'
                );
                if (
                    Object.hasOwn(params, 'expectedValue') &&
                    !isDeepStrictEqual(params.expectedValue, current)
                )
                    throw RpcError.Domain('ResourceConflict');
                const result = this.devices.validateConfigurationProfile(
                    params.value,
                    current
                );
                if (!result.valid)
                    throw RpcError.InvalidParams(
                        'Invalid configuration profile',
                        result.issues
                    );
                Object.defineProperty(draft, params.key, {
                    value: params.value,
                    enumerable: true,
                    configurable: true,
                    writable: true
                });
            });
            return {updated: params.key};
        }
        if (Object.hasOwn(params, 'expectedValue'))
            throw RpcError.InvalidParams(
                'Expected value is only supported for configuration profiles'
            );
        const val = params.value as SavedValue | undefined;
        const op =
            val?.id !== undefined && val?.id !== null ? 'update' : 'create';
        this.#checkRegistryWritePermission(
            sender,
            registry,
            params.key,
            op,
            val?.id ?? undefined
        );
        const stored =
            registry === 'actions' && params.key.toLowerCase() === 'rpc'
                ? await this.#withActionProvenance(sender, val)
                : params.value;
        await this.registry.addToRegistry(
            registry,
            params.key,
            stored,
            sender.getOrganizationId()
        );
        if (this.audit.isActionRegistry(registry)) {
            this.audit.auditActionWrite(sender, {
                registry,
                key: params.key,
                operation: op,
                actionId: val?.id ?? undefined,
                name: typeof val?.name === 'string' ? val.name : undefined
            });
        }
        return {updated: params.key};
    }

    // Known registries get downstream per-resource filtering inside
    // getItem/#fetchGetAll. Unknown registries are not org-partitioned —
    // global provider support only.
    #assertRegistryReadable(
        sender: Caller,
        registry: string,
        key?: string
    ): void {
        const reg = (registry ?? '').toLowerCase();
        const k = (key ?? '').toLowerCase();
        if (reg === 'memory') return;
        if (reg === 'dashboards') {
            if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
                throw RpcError.InvalidRequest(
                    'dashboards: use dashboard.* RPCs; Storage.* fallback is provider-support-only'
                );
            }
            return;
        }
        if (this.#isOrgScopedRegistryKey(reg, k)) return;
        if (reg === 'ui' || reg === 'configs') {
            // ui registry is the frontend's app-state store (loaded on
            // every boot). configs is admin-managed singletons —
            // getItem-level filtering happens downstream.
            return;
        }
        if (reg === 'actions') {
            // actions registry has exactly one known DB-scoped key
            // (rpc) — that path is caught by #isOrgScopedRegistryKey
            // above. Arbitrary actions.<other> keys are global file
            // state; provider support only.
            if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
                throw RpcError.InvalidRequest(
                    `No read permission on registry 'actions' key '${k || '(none)'}'`
                );
            }
            return;
        }
        if (reg === 'action-variables' || reg === 'action-variables-meta') {
            // Variables registry holds tenant rows that can hold secrets.
            // Match the Variables RPC contract: actions:read.
            if (!sender.hasCrudPermission('actions', 'read')) {
                throw RpcError.InvalidRequest(
                    `No read permission on registry '${reg}'`
                );
            }
            return;
        }
        if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
            throw RpcError.InvalidRequest(
                `No read permission on registry '${reg}'`
            );
        }
    }

    @Component.NoAudit
    @Component.Expose('GetItem', {params: StorageGetItemParamsDto})
    @Component.NoPermissions
    async getItem(params: StorageGetItemParamsDto, sender: Caller) {
        const registry = (params.registry ?? 'memory').toLowerCase();
        this.#assertRegistryReadable(sender, registry, params.key);

        if (registry === 'memory') {
            return this.config.items[params.key] ?? null;
        }
        if (registry === 'configs') {
            return this.configurationProfiles.readConfigurationProfile(
                sender,
                params.key
            );
        }
        const registryContent = await this.registry.getFromRegistry(
            registry,
            params.key,
            sender.getOrganizationId()
        );

        if (!registryContent) {
            return null;
        }

        // Whole-registry global bypass for global provider support only.
        // Tenant admins flow through the per-resource filters below.
        if (this.identityAccess.canCrossOrganizationBoundary(sender)) {
            return registryContent;
        }

        const key = (params.key ?? '').toLowerCase();
        if (
            (registry === 'actions' || key === 'rpc') &&
            Array.isArray(registryContent)
        ) {
            if (!sender.hasCrudPermission('actions', 'read')) {
                return [];
            }

            const allDeviceIds = new Set<string>();
            for (const act of registryContent) {
                for (const step of act.actions) {
                    for (const id of step.dst) allDeviceIds.add(id);
                }
            }
            const accessible = await sender.filterAccessibleDevices([
                ...allDeviceIds
            ]);

            const filtered: typeof registryContent = [];
            for (const act of registryContent) {
                let ok = true;
                for (const step of act.actions) {
                    for (const shellyID of step.dst) {
                        if (!accessible.has(shellyID)) {
                            ok = false;
                            break;
                        }
                    }
                    if (!ok) break;
                }
                if (ok) filtered.push(act);
            }
            return filtered;
        }

        if (registry === 'dashboards' || key === 'dashboards') {
            if (!sender.hasCrudPermission('dashboards', 'read')) {
                return Array.isArray(registryContent) ? [] : {};
            }

            if (Array.isArray(registryContent)) {
                return registryContent.filter((d: SavedValue | undefined) =>
                    this.identityAccess.isComponentPermissionAllowed(
                        this.identityAccess.canPerformComponentOperation(
                            sender,
                            'dashboards',
                            'read',
                            d?.id ?? undefined
                        )
                    )
                );
            }
            const result: Record<string, any> = {};
            for (const [id, val] of Object.entries(registryContent)) {
                const dashId =
                    (val as SavedValue | undefined)?.id ?? Number(id);
                if (
                    this.identityAccess.isComponentPermissionAllowed(
                        this.identityAccess.canPerformComponentOperation(
                            sender,
                            'dashboards',
                            'read',
                            dashId
                        )
                    )
                ) {
                    result[id] = val;
                }
            }
            return result;
        }

        return registryContent;
    }

    @Component.NoAudit
    @Component.Expose('Keys')
    @Component.NoPermissions
    async keys(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<StorageKeysParams>(
            rawParams ?? {},
            STORAGE_KEYS_PARAMS
        );
        const registry = (params.registry ?? 'memory').toLowerCase();
        this.#assertRegistryReadable(sender, registry);

        if (registry === 'memory') return Object.keys(this.config.items);
        if (registry === 'configs') {
            return this.configurationProfiles.listReadableConfigurationProfileKeys(
                sender
            );
        }
        return this.registry.getRegistryKeys(
            registry,
            sender.getOrganizationId()
        );
    }

    @Component.NoAudit
    @Component.Expose('GetAll')
    @Component.NoPermissions
    async getall(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<StorageKeysParams>(
            rawParams ?? {},
            STORAGE_GETALL_PARAMS
        );
        const registry = (params.registry ?? 'memory').toLowerCase();
        const result = await this.#fetchGetAll(registry, sender);
        this.#enforceGetAllSizeCap(registry, result);
        return result;
    }

    async #fetchGetAll(
        registry: string,
        sender: Caller
    ): Promise<Record<string, any>> {
        if (registry === 'memory') {
            return this.config.items;
        }
        this.#assertRegistryReadable(sender, registry);

        // Whole-registry global reads only for global provider support. Tenant
        // admins flow through the per-resource filters below so
        // file-backed state stays scoped per-resource where it can be.
        if (this.identityAccess.canCrossOrganizationBoundary(sender)) {
            return this.registry.getAll(registry, sender.getOrganizationId());
        }

        if (registry === 'dashboards') {
            if (!sender.hasCrudPermission('dashboards', 'read')) {
                return {};
            }
            const all = await this.registry.getAll(registry);
            const result: Record<string, any> = {};
            for (const id of Object.keys(all)) {
                const decision =
                    this.identityAccess.canPerformComponentOperation(
                        sender,
                        'dashboards',
                        'read',
                        Number(id)
                    );
                if (
                    this.identityAccess.isComponentPermissionAllowed(decision)
                ) {
                    result[id] = all[id];
                }
            }
            return result;
        }

        if (registry === 'configs') {
            return this.configurationProfiles.readReadableConfigurationProfiles(
                sender
            );
        }

        if (registry === 'actions') {
            if (!sender.hasCrudPermission('actions', 'read')) {
                return {};
            }
            return this.registry.getAll(registry);
        }

        if (
            registry === 'action-variables' ||
            registry === 'action-variables-meta'
        ) {
            if (!sender.hasCrudPermission('actions', 'read')) {
                return {};
            }
            return this.registry.getAll(registry, sender.getOrganizationId());
        }

        // Unreachable: #assertRegistryReadable above throws for unknown
        // registries when sender is not provider support; provider support
        // short-circuited at the top.
        return {};
    }

    // Guard the wire payload so a runaway registry can't blow up
    // first-load bandwidth. Callers should switch to Storage.Keys +
    // Storage.GetItem when this fires.
    #enforceGetAllSizeCap(registry: string, payload: unknown): void {
        const cap = tuning.storage.getAllMaxBytes;
        if (cap <= 0) return;
        const size = Buffer.byteLength(JSON.stringify(payload ?? {}), 'utf8');
        if (size <= cap) return;
        throw RpcError.InvalidRequest(
            `Storage.GetAll('${registry}') payload ${size}B exceeds FM_STORAGE_GETALL_MAX_BYTES=${cap}B; use Storage.Keys + Storage.GetItem instead.`
        );
    }

    // Auth is enforced inside `getall`'s body (scoped filtering per registry).
    @Component.NoAudit
    @Component.Expose('List')
    @Component.NoPermissions
    async list(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<StorageKeysParams>(
            rawParams ?? {},
            STORAGE_GETALL_PARAMS
        );
        const dict = (await this.getall(params, sender)) as Record<
            string,
            unknown
        >;
        const entries =
            dict && typeof dict === 'object' ? Object.entries(dict) : [];
        const items = entries.map(([key, value]) => ({key, value}));
        return buildListResponse(items, items.length, items.length, 0);
    }

    @Component.Expose('RemoveItem')
    @Component.CheckPermissions(canWriteAuthenticated)
    async removeItem(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<StorageRemoveItemParams>(
            rawParams,
            STORAGE_REMOVE_ITEM_PARAMS
        );
        const registry = (params.registry ?? 'memory').toLowerCase();
        this.#checkRegistryWritePermission(
            sender,
            registry,
            params.key,
            'delete',
            params.value?.id
        );

        if (registry === 'configs') {
            await this.registry.mutateRegistry(registry, (draft) => {
                const current = Object.hasOwn(draft, params.key)
                    ? draft[params.key]
                    : null;
                if (
                    Object.hasOwn(params, 'expectedValue') &&
                    !isDeepStrictEqual(params.expectedValue, current)
                )
                    throw RpcError.Domain('ResourceConflict');
                delete draft[params.key];
            });
            return {removed: params.key};
        }
        if (Object.hasOwn(params, 'expectedValue'))
            throw RpcError.InvalidParams(
                'Expected value is only supported for configuration profiles'
            );

        if (registry === 'memory') {
            this.setConfig({
                items: {[params.key]: undefined}
            });
        } else {
            await this.registry.removeFromRegistry(
                registry,
                params.key,
                params.value,
                sender.getOrganizationId()
            );
            if (this.audit.isActionRegistry(registry)) {
                this.audit.auditActionWrite(sender, {
                    registry,
                    key: params.key,
                    operation: 'delete',
                    actionId: params.value?.id
                });
            }
        }

        return {removed: params.key};
    }

    protected override checkConfigKey(key: string, value: any): boolean {
        switch (key) {
            case 'items':
                return typeof value === 'object';
            case 'enable':
                return typeof value === 'boolean';
            default:
                return super.checkConfigKey(key, value);
        }
    }

    protected override applyConfigKey(key: string, value: any): void {
        switch (key) {
            case 'items':
                if (typeof value === 'object')
                    for (const inner_key in value) {
                        const inner_value = value[inner_key];
                        if (inner_value === undefined) {
                            delete this.config.items[inner_key];
                            continue;
                        }
                        this.config.items[inner_key] = inner_value;
                    }
                break;
            case 'enable':
                this.config.enable = Boolean(value);
                break;
        }
    }

    protected override getDefaultConfig() {
        return {
            enable: true,
            items: {}
        };
    }

    override getConfig() {
        return {
            enable: this.config.enable
        };
    }

    override getStatus(): Record<string, any> {
        return {
            length: JSON.stringify(this.config.items).length
        };
    }
}
