import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    ENTITY_DESCRIBE,
    ENTITY_LIST_MAX_LIMIT,
    ENTITY_LIST_PARAMS_SCHEMA,
    type EntityCapabilityResponse,
    type EntityGetActionSchemaResponse,
    type EntityGetResponse,
    type EntityInvokeActionParams,
    type EntityInvokeActionResponse,
    type EntityListParams
} from '../../../../../types/api/entity';
import {
    EntityGetActionSchemaParamsSchemaDto,
    EntityGetCapabilitiesParamsSchemaDto,
    EntityGetParamsSchemaDto,
    EntityInvokeActionParamsSchemaDto
} from '../../../../../types/api/entity.params.dto';
import {
    assertDeviceReadAccessAsync,
    canReadDeviceFieldAsync
} from '../../../../identity-access/application/services/component/entityPermissions';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import * as DeviceCollector from '../DeviceCollector';
import {
    ActionAdapter,
    type ActionKind,
    actionCategory,
    actionParamsSchemaFor
} from '../entity/actionAdapter';
import {
    bluetoothDeviceSnapshot,
    bluetoothEntityGetResponse,
    bluetoothEntityListItems,
    bluetoothEntityStatusFrom,
    parseBluetoothEntityId
} from '../ports/deviceListBluetoothEntity.slot';
import {
    createDeviceCollectorSnapshotFetcher,
    enrichBluetoothDeviceWithGatewayStatus,
    getBluetoothDevice,
    listBluetoothDevices,
    listBluetoothDevicesByExternalIds
} from '../ports/deviceListSource.slot';
import {assertNodeRedServiceMayCall} from '../ports/requestChecks.slot';
import {
    invokeVirtualDeviceRoleCommand,
    isVirtualEntityId,
    listVirtualEntities,
    listVirtualEntityOwners,
    resolveVirtualEntity
} from '../ports/virtualEntity.slot';
import {
    type EntityListItem,
    type EntityListSegment,
    type EntityOwner,
    pageEntityList
} from './entityListPaging';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {entity_t} from '../../../../../platform/rpc/types';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {
    DevicesVirtualEntityOwnerSummary as VirtualEntityOwnerSummary,
    DevicesVirtualEntityResolution as VirtualEntityResolution
} from '../../../public/types/devices.virtualEntity.types';
import type AbstractDevice from '../AbstractDevice';

function virtualEntityDeps(organizationId: string) {
    const physicalSnapshot = createDeviceCollectorSnapshotFetcher(
        DeviceCollector.getDevice
    );
    const bluetoothSnapshots = new Map<
        string,
        Promise<ReturnType<typeof bluetoothDeviceSnapshot> | null>
    >();
    return {
        queryRows: PostgresProvider.queryRows,
        getSourceSnapshot: async (externalId: string) => {
            const physical = physicalSnapshot(externalId);
            if (physical) return physical;
            if (!externalId.startsWith('blu_')) return null;
            const cached = bluetoothSnapshots.get(externalId);
            if (cached) return cached;
            const snapshot = getBluetoothDevice(
                organizationId,
                externalId
            ).then((bluetooth) => {
                if (!bluetooth) return null;
                const gateway = bluetooth.primaryTransport
                    ?.shellyDeviceExternalId
                    ? physicalSnapshot(
                          bluetooth.primaryTransport.shellyDeviceExternalId
                      )
                    : null;
                return bluetoothDeviceSnapshot({device: bluetooth, gateway});
            });
            bluetoothSnapshots.set(externalId, snapshot);
            return snapshot;
        }
    };
}

async function resolveVirtualEntityForSender(
    sender: Caller,
    entityId: string
): Promise<VirtualEntityResolution | null> {
    const organizationId = sender.getOrganizationId();
    if (!organizationId || !isVirtualEntityId(entityId)) return null;
    return resolveVirtualEntity(
        {organizationId, entityId},
        virtualEntityDeps(organizationId)
    );
}

async function resolveReadableVirtualEntity(
    sender: Caller,
    entityId: string
): Promise<VirtualEntityResolution | null> {
    const entity = await resolveVirtualEntityForSender(sender, entityId);
    if (!entity) return null;
    await assertDeviceReadAccessAsync(sender, entity.deviceExternalId);
    return entity;
}

// Entities on a promoted BLU device are DB rows, not in DeviceCollector, so the
// read methods look them up here. Loads the device + gateway-projected snapshot
// (for presence + live status), with the read permission check.
async function loadBluetoothEntity(
    sender: Caller,
    entityId: string
): Promise<{
    parsed: NonNullable<ReturnType<typeof parseBluetoothEntityId>>;
    device: NonNullable<Awaited<ReturnType<typeof getBluetoothDevice>>>;
    snapshot: ReturnType<typeof bluetoothDeviceSnapshot>;
} | null> {
    const parsed = parseBluetoothEntityId(entityId);
    if (!parsed) return null;
    const organizationId = sender.getOrganizationId();
    if (!organizationId) return null;
    const device = await getBluetoothDevice(organizationId, parsed.externalId);
    if (!device) return null;
    await assertDeviceReadAccessAsync(sender, parsed.externalId);
    const gateway = device.primaryTransport?.shellyDeviceExternalId
        ? createDeviceCollectorSnapshotFetcher(DeviceCollector.getDevice)(
              device.primaryTransport.shellyDeviceExternalId
          )
        : null;
    return {
        parsed,
        device,
        snapshot: bluetoothDeviceSnapshot({device, gateway})
    };
}

async function resolveBluetoothEntity(
    sender: Caller,
    entityId: string
): Promise<EntityGetResponse | null> {
    const ctx = await loadBluetoothEntity(sender, entityId);
    if (!ctx) return null;
    return bluetoothEntityGetResponse(
        entityId,
        ctx.device,
        ctx.snapshot.presence === 'online'
    ) as EntityGetResponse | null;
}

async function resolveExecutableVirtualEntity(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    entityId: string
): Promise<VirtualEntityResolution | null> {
    const entity = await resolveVirtualEntityForSender(sender, entityId);
    if (!entity) return null;
    await identityAccess.requireComponentPermissionAsync(
        sender,
        'devices',
        'execute',
        entity.deviceExternalId
    );
    return entity;
}

function deviceActionContext(
    bundle: NonNullable<ReturnType<typeof DeviceCollector.findEntityAndDevice>>
) {
    const channelId = (bundle.entity.properties as {id?: number}).id;
    return {
        deviceMethods: bundle.device.methods,
        componentConfig:
            bundle.entity.type === 'camera'
                ? bundle.device.config?.[`camera:${channelId}`]
                : undefined
    };
}

// One home for the capability shape — splits actions into control (rendered as
// controls) and maintenance (rendered quietly). maintenanceActions is derived
// from actionCategory, never hand-listed.
function capabilityResponse(
    type: string,
    actions: readonly ActionKind[]
): EntityCapabilityResponse {
    return {
        type,
        actions: [...actions],
        maintenanceActions: actions.filter(
            (a) => actionCategory(a) === 'maintenance'
        )
    };
}

function sourceDeviceMethods(
    entity: VirtualEntityResolution
): readonly string[] | null {
    return (
        DeviceCollector.getDevice(entity.sourceDeviceExternalId)?.methods ??
        null
    );
}

function virtualEntityGetResponse(entity: VirtualEntityResolution) {
    return {
        id: entity.entity.id,
        name: entity.entity.name,
        type: entity.entity.type,
        source: entity.deviceExternalId,
        online: entity.online,
        properties: entity.entity.properties as Record<string, unknown>
    };
}

async function readableVirtualEntities(
    identityAccess: IdentityAccessFacade,
    sender: Caller
): Promise<VirtualEntityResolution[]> {
    const organizationId = sender.getOrganizationId();
    if (!organizationId) return [];
    const owners = await accessibleVirtualEntityOwners(
        identityAccess,
        sender,
        organizationId
    );
    const ownerIds = owners.map((owner) => owner.deviceExternalId);
    if (ownerIds.length === 0) return [];
    const entities = await listVirtualEntities(
        {organizationId, deviceExternalIds: ownerIds},
        virtualEntityDeps(organizationId)
    );
    return entities;
}

async function accessibleVirtualEntityOwners(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    organizationId: string
): Promise<VirtualEntityOwnerSummary[]> {
    const owners = await listVirtualEntityOwners(
        {organizationId},
        {queryRows: PostgresProvider.queryRows}
    );
    if (
        owners.length === 0 ||
        identityAccess.canCrossOrganizationBoundary(sender)
    ) {
        return owners;
    }
    const accessible = await sender.filterAccessibleDevices([
        ...new Set(owners.map((owner) => owner.deviceExternalId))
    ]);
    return owners.filter((owner) => accessible.has(owner.deviceExternalId));
}

function virtualEntityListItem(
    entity: VirtualEntityResolution
): entity_t & {source: string; online: boolean} {
    return {
        ...(entity.entity as unknown as entity_t),
        source: entity.deviceExternalId,
        online: entity.online
    };
}

async function readableBluetoothEntities(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    organizationId: string,
    scope?: ReadonlySet<string>
): Promise<Array<entity_t & {source: string; online: boolean}>> {
    const result = scope
        ? {
              items: await listBluetoothDevicesByExternalIds(organizationId, [
                  ...scope
              ])
          }
        : await listBluetoothDevices(organizationId, {limit: 0});
    if (result.items.length === 0) return [];
    const allowed = identityAccess.canCrossOrganizationBoundary(sender)
        ? new Set(result.items.map((device) => device.externalId))
        : await sender.filterAccessibleDevices(
              result.items.map((device) => device.externalId)
          );
    const physicalSnapshot = createDeviceCollectorSnapshotFetcher(
        DeviceCollector.getDevice
    );
    return result.items.flatMap((device) => {
        if (!allowed.has(device.externalId)) return [];
        const gatewayExternalId =
            device.primaryTransport?.shellyDeviceExternalId;
        const gateway = gatewayExternalId
            ? physicalSnapshot(gatewayExternalId)
            : null;
        const enriched = enrichBluetoothDeviceWithGatewayStatus(
            device,
            gateway
        );
        const snapshot = bluetoothDeviceSnapshot({
            device: enriched,
            gateway
        });
        return bluetoothEntityListItems(
            enriched,
            gateway?.presence ?? null,
            snapshot.presence === 'online'
        ) as Array<entity_t & {source: string; online: boolean}>;
    });
}

/** Reads a value once per request, on first use. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
    let value: Promise<T> | undefined;
    return () => {
        value ??= read();
        return value;
    };
}

function ownersOf(items: readonly EntityListItem[]): EntityOwner[] {
    const counts = new Map<string, number>();
    for (const item of items) {
        counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
    }
    return [...counts]
        .map(([owner, count]) => ({owner, count}))
        .sort((a, b) => (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0));
}

function physicalEntitySegment(
    sender: Caller,
    scope: ReadonlySet<string> | undefined
): EntityListSegment {
    const visible = new Map<string, AbstractDevice>();
    return {
        owners: once(async () => {
            const candidates = scope
                ? [...scope].flatMap(
                      (shellyID) => DeviceCollector.getDevice(shellyID) ?? []
                  )
                : DeviceCollector.getAll();
            const accessible = await sender.filterAccessibleDevices(
                candidates.map((device) => device.shellyID)
            );
            for (const device of candidates) {
                if (accessible.has(device.shellyID)) {
                    visible.set(device.shellyID, device);
                }
            }
            return [...visible.values()]
                .map((device) => ({
                    owner: device.shellyID,
                    count: device.entities.length
                }))
                .sort((a, b) =>
                    a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0
                );
        }),
        async load(owners) {
            return owners.flatMap((owner) => {
                const device = visible.get(owner);
                if (!device) return [];
                const online = device.presence === 'online';
                return device.entities.map((entity) => ({
                    ...entity,
                    source: device.shellyID,
                    online
                }));
            });
        }
    };
}

function virtualEntitySegment(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    input: {
        organizationId: string | undefined;
        scope: ReadonlySet<string> | undefined;
    }
): EntityListSegment {
    const {organizationId, scope} = input;
    return {
        owners: once(async () => {
            if (!organizationId) return [];
            const owners = await accessibleVirtualEntityOwners(
                identityAccess,
                sender,
                organizationId
            );
            return owners
                .filter((owner) => !scope || scope.has(owner.deviceExternalId))
                .map((owner) => ({
                    owner: owner.deviceExternalId,
                    count: owner.entityCount
                }));
        }),
        async load(owners) {
            if (!organizationId) return [];
            const entities = await listVirtualEntities(
                {organizationId, deviceExternalIds: owners},
                virtualEntityDeps(organizationId)
            );
            return entities.map(virtualEntityListItem);
        }
    };
}

function bluetoothEntitySegment(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    input: {
        organizationId: string | undefined;
        scope: ReadonlySet<string> | undefined;
    }
): EntityListSegment {
    const {organizationId, scope} = input;
    const items = once(async () =>
        organizationId
            ? readableBluetoothEntities(
                  identityAccess,
                  sender,
                  organizationId,
                  scope
              )
            : []
    );
    return {
        owners: async () => ownersOf(await items()),
        async load(owners) {
            const wanted = new Set(owners);
            return (await items()).filter((item) => wanted.has(item.source));
        }
    };
}

function statusRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return value === null || value === undefined ? {} : {value};
    }
    return value as Record<string, unknown>;
}

function physicalEntityStatus(
    entity: entity_t,
    device: any
): Record<string, any> {
    const embeddedIn = (entity.properties as {embeddedIn?: unknown})
        ?.embeddedIn;
    if (entity.type === 'temperature' && typeof embeddedIn === 'string') {
        return statusRecord(device.status[embeddedIn]?.temperature) as Record<
            string,
            any
        >;
    }
    return device.status[`${entity.type}:${entity.properties.id}`] ?? {};
}

function physicalEntityConfig(
    entity: entity_t,
    device: any
): Record<string, any> {
    const embeddedIn = (entity.properties as {embeddedIn?: unknown})
        ?.embeddedIn;
    if (entity.type === 'temperature' && typeof embeddedIn === 'string') {
        return statusRecord(device.config[embeddedIn]?.temperature) as Record<
            string,
            any
        >;
    }
    return device.config[`${entity.type}:${entity.properties.id}`] ?? {};
}

function addAuditShellyId(params: unknown, shellyID: string): void {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return;
    (params as Record<string, unknown>).shellyID = shellyID;
}

export async function canInvokeEntityAction(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    params: unknown
): Promise<boolean> {
    const entityId = entityIdParam(params);
    if (entityId && isVirtualEntityId(entityId)) {
        return identityAccess.canUseAuthenticatedRead(sender);
    }
    const itemId = entityId ? physicalEntityDeviceId(entityId) : undefined;
    const decision = await identityAccess.canPerformComponentOperationAsync(
        sender,
        'devices',
        'execute',
        itemId
    );
    return identityAccess.isComponentPermissionAllowed(decision);
}

function entityIdParam(params: unknown): string | undefined {
    if (!params || typeof params !== 'object') return undefined;
    const id = (params as {id?: unknown}).id;
    return typeof id === 'string' ? id : undefined;
}

function physicalEntityDeviceId(entityId: string): string | undefined {
    return DeviceCollector.findEntityAndDevice(entityId)?.device.shellyID as
        | string
        | undefined;
}

@Injectable()
export default class EntityComponent extends Component<any> {
    declare config: never;

    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly actionAdapter: ActionAdapter
    ) {
        super('entity', {viewer_visible: true});
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canUseAuthenticatedRead(
        this: EntityComponent,
        sender: Caller
    ): boolean {
        return this.identityAccess.canUseAuthenticatedRead(sender);
    }

    private static canInvokeEntityAction(
        this: EntityComponent,
        sender: Caller,
        params: unknown
    ): Promise<boolean> {
        return canInvokeEntityAction(this.identityAccess, sender, params);
    }

    protected override configureMethods(): void {
        this.methods.delete('setconfig');
    }

    protected override checkConfigKey(_key: string, _value: any): boolean {
        return false;
    }

    // Entity.* params.id is an entity id, not a shellyID. The base permission
    // gate uses this to scope-check against devices — so we resolve it to
    // the owning device's shellyID here.
    protected override extractItemId(params?: any): string | undefined {
        const id = params?.id;
        if (typeof id !== 'string') return undefined;
        return DeviceCollector.findEntityAndDevice(id)?.device.shellyID as
            | string
            | undefined;
    }

    override getStatus(params?: any): Record<string, any> {
        if (!params || typeof params?.id !== 'string') {
            const keys = DeviceCollector.getAll().flatMap((device) =>
                device.entities.map((entity) => entity.id)
            );
            return {entities_count: keys.length, entities: keys};
        }
        const bundle = DeviceCollector.findEntityAndDevice(params.id);
        if (!bundle) return {};
        const {entity, device} = bundle;
        return physicalEntityStatus(entity, device);
    }

    override getConfig(params?: any): Record<string, any> {
        if (!params || typeof params?.id !== 'string') return {};
        const bundle = DeviceCollector.findEntityAndDevice(params.id);
        if (!bundle) return {};
        const {entity, device} = bundle;
        return physicalEntityConfig(entity, device);
    }

    // Sender-aware variants wired into addDefaultMethods.
    async #getStatusForSender(
        params: any,
        sender: Caller
    ): Promise<Record<string, any>> {
        if (!params || typeof params?.id !== 'string') {
            const devices = DeviceCollector.getAll();
            const visible = this.identityAccess.canCrossOrganizationBoundary(
                sender
            )
                ? devices
                : await this.#filterDevicesBySender(devices, sender);
            const physicalKeys = visible.flatMap((device) =>
                device.entities.map((entity) => entity.id)
            );
            const virtualKeys = (
                await readableVirtualEntities(this.identityAccess, sender)
            ).map((entity) => entity.entity.id);
            const keys = [...physicalKeys, ...virtualKeys];
            return {entities_count: keys.length, entities: keys};
        }
        const bundle = DeviceCollector.findEntityAndDevice(params.id);
        if (!bundle) {
            const virtualEntity = await resolveReadableVirtualEntity(
                sender,
                params.id
            );
            if (virtualEntity) return statusRecord(virtualEntity.status);
            const bluetooth = await loadBluetoothEntity(sender, params.id);
            return bluetooth
                ? bluetoothEntityStatusFrom(
                      params.id,
                      bluetooth.snapshot.status ?? {}
                  )
                : {};
        }
        const {entity, device} = bundle;
        if (!(await canReadDeviceFieldAsync(sender, device.shellyID))) {
            return {};
        }
        return physicalEntityStatus(entity, device);
    }

    async #getConfigForSender(
        params: any,
        sender: Caller
    ): Promise<Record<string, any>> {
        if (!params || typeof params?.id !== 'string') return {};
        const bundle = DeviceCollector.findEntityAndDevice(params.id);
        if (!bundle) return {};
        const {entity, device} = bundle;
        if (!(await canReadDeviceFieldAsync(sender, device.shellyID))) {
            return {};
        }
        return physicalEntityConfig(entity, device);
    }

    async #filterDevicesBySender(
        devices: ReturnType<typeof DeviceCollector.getAll>,
        sender: Caller
    ) {
        const allowed = await sender.filterAccessibleDevices(
            devices.map((d) => d.shellyID)
        );
        return devices.filter((d) => allowed.has(d.shellyID));
    }

    protected override configureDefaultReadMethods(): void {
        this.replaceDefaultReadMethods({
            getStatus: (params, sender) =>
                this.#getStatusForSender(params, sender),
            getConfig: (params, sender) =>
                this.#getConfigForSender(params, sender)
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ENTITY_DESCRIBE;
    }

    /**
     * Return the backend-declared capability set for an entity. Phase 1b
     * wires InvokeAction against the same registry.
     *
     * Permission model: requires `devices:read` on the entity's parent
     * device — admin-only check is skipped the same way `GetInfo` does.
     */
    @Component.NoAudit
    @Component.Expose('GetCapabilities', {
        params: EntityGetCapabilitiesParamsSchemaDto
    })
    @Component.CheckPermissions(EntityComponent.canUseAuthenticatedRead)
    async getCapabilities(
        validated: EntityGetCapabilitiesParamsSchemaDto,
        sender: Caller
    ): Promise<EntityCapabilityResponse> {
        const bundle = DeviceCollector.findEntityAndDevice(validated.id);
        if (!bundle) {
            const virtualEntity = await resolveReadableVirtualEntity(
                sender,
                validated.id
            );
            if (virtualEntity) return this.virtualCapabilities(virtualEntity);
            // BLU sensors are read-only telemetry — no actions. Controls
            // (buttons/TRVs) will add actions once InvokeAction supports BLU.
            const bluetooth = await loadBluetoothEntity(sender, validated.id);
            if (bluetooth) return capabilityResponse(bluetooth.parsed.type, []);
            throw RpcError.NotFound('entity', validated.id);
        }
        await assertDeviceReadAccessAsync(
            sender,
            bundle.device.shellyID as string
        );

        const actionContext = deviceActionContext(bundle);
        const candidateActions = this.actionAdapter.actionsForEntityType(
            bundle.entity.type,
            actionContext
        );
        const deviceMethods = bundle.device.methods;
        // Filter by what the device actually advertises. An empty method
        // list (old devices, unit tests) falls back to the full candidate
        // set — behavior is unchanged until Shelly.ListMethods is wired.
        const actions =
            deviceMethods && deviceMethods.length > 0
                ? candidateActions.filter((action) => {
                      const method = this.actionAdapter.shellyMethodForAction(
                          bundle.entity.type,
                          action,
                          actionContext
                      );
                      return method !== null && deviceMethods.includes(method);
                  })
                : candidateActions;
        return capabilityResponse(bundle.entity.type, actions);
    }

    @Component.Expose('GetActionSchema', {
        params: EntityGetActionSchemaParamsSchemaDto
    })
    @Component.CheckPermissions(EntityComponent.canUseAuthenticatedRead)
    async getActionSchema(
        validated: EntityGetActionSchemaParamsSchemaDto,
        sender: Caller
    ): Promise<EntityGetActionSchemaResponse> {
        const bundle = DeviceCollector.findEntityAndDevice(validated.id);
        if (!bundle) {
            const virtualEntity = await resolveReadableVirtualEntity(
                sender,
                validated.id
            );
            if (!virtualEntity) throw RpcError.NotFound('entity', validated.id);
            this.assertVirtualActionSupported(virtualEntity, validated.action);
            return {
                type: virtualEntity.entity.type,
                action: validated.action,
                schema: actionParamsSchemaFor(
                    validated.action,
                    virtualEntity.entity.type
                )
            };
        }
        await assertDeviceReadAccessAsync(
            sender,
            bundle.device.shellyID as string
        );
        const supported = this.actionAdapter.actionsForEntityType(
            bundle.entity.type,
            deviceActionContext(bundle)
        );
        if (!(supported as readonly string[]).includes(validated.action)) {
            throw RpcError.Domain('EntityCapabilityUnknown', {
                details: {action: validated.action, type: bundle.entity.type}
            });
        }
        return {
            type: bundle.entity.type,
            action: validated.action,
            schema: actionParamsSchemaFor(validated.action, bundle.entity.type)
        };
    }

    /**
     * Return the normalized summary of a single entity. Replaces the
     * legacy `Entity.GetInfo` method — Phase 1 cutover deletes GetInfo
     * and migrates frontend callers to `Get`.
     */
    @Component.NoAudit
    @Component.Expose('Get', {params: EntityGetParamsSchemaDto})
    @Component.CheckPermissions(EntityComponent.canUseAuthenticatedRead)
    async get(
        validated: EntityGetParamsSchemaDto,
        sender: Caller
    ): Promise<EntityGetResponse> {
        const bundle = DeviceCollector.findEntityAndDevice(validated.id);
        if (!bundle) {
            const virtualEntity = await resolveReadableVirtualEntity(
                sender,
                validated.id
            );
            if (virtualEntity) return virtualEntityGetResponse(virtualEntity);
            const bluetooth = await resolveBluetoothEntity(
                sender,
                validated.id
            );
            if (bluetooth) return bluetooth;
            throw RpcError.NotFound('entity', validated.id);
        }
        const shellyID = bundle.device.shellyID as string;
        await assertDeviceReadAccessAsync(sender, shellyID);
        const entity = bundle.entity;
        return {
            id: entity.id,
            name: entity.name,
            type: entity.type,
            source: shellyID,
            online: bundle.device.presence === 'online',
            properties: entity.properties as Record<string, unknown>
        };
    }

    /**
     * Invoke a capability action on an entity. The backend looks up the
     * entity, translates the action verb to the right Shelly device RPC
     * via the action adapter, and dispatches.
     *
     * Frontend callers no longer need to know per-type method names —
     * Phase 1 cutover deletes `toggleSet/dimmerActions/bulbActions` from
     * `entity-registry.ts` in favor of this method.
     */
    @Component.Expose('InvokeAction', {
        params: EntityInvokeActionParamsSchemaDto
    })
    @Component.CheckPermissions(EntityComponent.canInvokeEntityAction)
    async invokeAction(
        params: EntityInvokeActionParamsSchemaDto,
        sender: Caller
    ): Promise<EntityInvokeActionResponse> {
        const validated = params;

        const bundle = DeviceCollector.findEntityAndDevice(validated.id);
        if (!bundle) {
            const virtualEntity = await resolveExecutableVirtualEntity(
                this.identityAccess,
                sender,
                validated.id
            );
            if (!virtualEntity) throw RpcError.NotFound('entity', validated.id);
            return this.invokeVirtualEntityAction(
                sender,
                validated,
                virtualEntity
            );
        }
        addAuditShellyId(params, bundle.device.shellyID as string);

        // Reject unsupported actions up front (translateAction's
        // "no builder" branch otherwise blames a backend bug)
        const supported = this.actionAdapter.actionsForEntityType(
            bundle.entity.type,
            deviceActionContext(bundle)
        );
        if (!(supported as readonly string[]).includes(validated.action)) {
            throw RpcError.Domain('EntityCapabilityUnknown', {
                details: {action: validated.action, type: bundle.entity.type}
            });
        }
        // The device is the authority on what it accepts. Dispatch and surface
        // its real refusal reason; Shelly.ListMethods omits service-owned
        // virtual namespaces (XT1), so gating on it wrongly blocks control.

        // Validate the action's params against its per-action schema
        const actionSchema = actionParamsSchemaFor(
            validated.action,
            bundle.entity.type
        );
        const actionParams = validateOrThrow<Record<string, unknown>>(
            validated.params ?? {},
            actionSchema
        );

        const channelId = (bundle.entity.properties as {id?: number}).id;
        if (typeof channelId !== 'number') {
            throw RpcError.Domain('EntityCapabilityUnknown', {
                message: `Entity ${validated.id} has no numeric channel id`,
                details: {
                    entityId: validated.id,
                    reason: 'missing-channel-id'
                }
            });
        }

        const translation = this.actionAdapter.translateAction({
            entityType: bundle.entity.type,
            channelId,
            action: validated.action,
            actionParams,
            ...deviceActionContext(bundle)
        });
        if (!translation.ok) {
            throw RpcError.InvalidRequest(translation.reason);
        }

        let result: unknown;
        try {
            result = await bundle.device.sendRPC(
                translation.call.method,
                translation.call.params
            );
        } catch (err) {
            throw RpcError.DeviceFailed(
                translation.call.method,
                err,
                bundle.device.shellyID
            );
        }

        return {
            id: validated.id,
            action: validated.action,
            result: result ?? null
        };
    }

    @Component.NoAudit
    @Component.Expose('List')
    @Component.NoPermissions
    async listEntities(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<EntityListParams>(
            rawParams ?? {},
            ENTITY_LIST_PARAMS_SCHEMA
        );
        const scope = params.shellyIDs ? new Set(params.shellyIDs) : undefined;
        const organizationId = sender.getOrganizationId();
        const page = await pageEntityList(
            [
                physicalEntitySegment(sender, scope),
                virtualEntitySegment(this.identityAccess, sender, {
                    organizationId,
                    scope
                }),
                bluetoothEntitySegment(this.identityAccess, sender, {
                    organizationId,
                    scope
                })
            ],
            {
                request: params,
                bounds: {
                    defaultLimit: tuning.db.entityListPageMax,
                    maxLimit: ENTITY_LIST_MAX_LIMIT
                }
            }
        );
        return {
            items: page.items,
            ...(page.total === undefined ? {} : {total: page.total}),
            limit: page.limit,
            ...(page.offset === undefined ? {} : {offset: page.offset}),
            has_more: page.has_more,
            next_cursor: page.nextCursor
        };
    }

    protected override getDefaultConfig() {
        return {};
    }

    private virtualCapabilities(
        entity: VirtualEntityResolution
    ): EntityCapabilityResponse {
        return capabilityResponse(
            entity.entity.type,
            this.supportedVirtualActions(entity)
        );
    }

    private assertVirtualActionSupported(
        entity: VirtualEntityResolution,
        action: string
    ): void {
        const supported = this.supportedVirtualActions(entity);
        if (!(supported as readonly string[]).includes(action)) {
            throw RpcError.Domain('EntityCapabilityUnknown', {
                details: {action, type: entity.entity.type}
            });
        }
    }

    private supportedVirtualActions(entity: VirtualEntityResolution) {
        const candidateActions = this.effectiveVirtualActions(entity);
        const sourceMethods = sourceDeviceMethods(entity);
        if (sourceMethods === null) return [];
        if (sourceMethods.length === 0) return candidateActions;
        return candidateActions.filter((action) => {
            const method = this.actionAdapter.shellyMethodForAction(
                entity.entity.type,
                action
            );
            return method !== null && sourceMethods.includes(method);
        });
    }

    private effectiveVirtualActions(entity: VirtualEntityResolution) {
        return entity.entity.properties.writable
            ? this.actionAdapter.actionsForEntityType(entity.entity.type)
            : [];
    }

    private async invokeVirtualEntityAction(
        sender: Caller,
        input: EntityInvokeActionParams,
        entity: VirtualEntityResolution
    ): Promise<EntityInvokeActionResponse> {
        this.assertVirtualActionSupported(entity, input.action);
        const actionParams = validateOrThrow<Record<string, unknown>>(
            input.params ?? {},
            actionParamsSchemaFor(input.action, entity.entity.type)
        );
        const organizationId = sender.getOrganizationId();
        if (!organizationId) throw RpcError.Unauthorized();
        const result = await invokeVirtualDeviceRoleCommand(
            organizationId,
            {
                externalId: entity.deviceExternalId,
                roleKey: entity.roleKey,
                action: input.action,
                params: actionParams
            },
            {
                actorId:
                    sender.getUser()?.username ?? sender.getUserId() ?? null,
                organizationId,
                ipAddress: sender.getSourceIp(),
                authorizeSource: (deviceExternalId) =>
                    this.identityAccess
                        .requireComponentPermissionAsync(
                            sender,
                            'devices',
                            'execute',
                            deviceExternalId
                        )
                        .then(() => undefined),
                authorizeDeviceCall: (call) =>
                    assertNodeRedServiceMayCall(sender, call)
            }
        );
        return {
            id: input.id,
            action: input.action,
            result: result.result ?? null
        };
    }
}
