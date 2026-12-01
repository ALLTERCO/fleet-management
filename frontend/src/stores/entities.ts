import {defineStore} from 'pinia';
import {computed, ref, shallowRef, triggerRef} from 'vue';

import {
    entityCommandLatestIntentKey,
    predictedStatusPatchFor
} from '@/helpers/entityCommandCatalog';

import {debugWarn} from '../tools/debug';
import * as ws from '../tools/websocket';
import {useDevicesStore} from './devices';
import {createIdBatchReads} from './idBatchReads';
import {createRefreshCoordinator} from './refreshCoordinator';
import {createStaleGuard} from './staleGuard';

import type {entity_t} from '../types';

interface EntityCommand {
    action: string;
    params?: Record<string, unknown>;
}

interface CommandHandle {
    isConfirmed(): boolean;
    isSuperseded(): boolean;
    revert(): void;
}

interface PreparedCommand extends EntityCommand {
    entityID: string;
    handle: CommandHandle | null;
}

interface QueuedCommand extends PreparedCommand {
    fingerprint: string;
    resolve(value: unknown): void;
    reject(error: unknown): void;
}

interface CommandLane {
    current: QueuedCommand | undefined;
    queued?: QueuedCommand;
}

/** entity.list's largest page; a read of 100 devices fits in one. */
const ENTITY_READ_PAGE_LIMIT = 5000;

export const useEntityStore = defineStore('entities', () => {
    const entities = shallowRef<Record<string, entity_t>>({});
    // Version counter to force reactivity when entities change (shallowRef doesn't track deep changes)
    const version = ref(0);
    const eventListeners: Map<string, Array<(event: string) => void>> = new Map<
        string,
        Array<(event: string) => void>
    >();

    const entityRefresh = createRefreshCoordinator(refreshEntities);
    // The full list is read once at start; after that, devices are read by id.
    let bulkLoaded = false;
    let bulkInFlight = false;
    const ownerReads = createIdBatchReads({
        read: readEntitiesOfDevices,
        onError: (reason) =>
            debugWarn('[entities] read by device failed', reason)
    });
    // Guards the entities map: WS mutations bump; a stale refresh replays them.
    const entitiesGuard = createStaleGuard();
    // Writes recorded while a bulk refresh is in flight (null = removal).
    let refreshWrites: Map<string, entity_t | null> | null = null;
    const commandLanes = new Map<string, CommandLane>();

    async function fetchEntities() {
        await entityRefresh.request();
    }

    async function refreshEntities(): Promise<void> {
        // Bump at start: latest-wins between list fetches.
        const token = entitiesGuard.bump();
        const writes = new Map<string, entity_t | null>();
        refreshWrites = writes;
        bulkInFlight = true;
        const collected: Record<string, entity_t> = {};
        try {
            await ws.listEntitiesChunked((chunk) => {
                Object.assign(collected, chunk);
            });
        } finally {
            refreshWrites = null;
            bulkInFlight = false;
        }
        // Writes landed mid-flight: replay them on top instead of dropping the load.
        if (entitiesGuard.isStale(token)) replayWrites(collected, writes);
        entities.value = collected;
        version.value++;
        bulkLoaded = true;
    }

    /** One entity.list read of the named devices, every page of it. */
    async function readEntitiesOfDevices(shellyIDs: string[]): Promise<void> {
        let cursor: string | null = null;
        do {
            const page: {items?: entity_t[]; next_cursor?: string | null} =
                await ws.sendRPC('FLEET_MANAGER', 'entity.list', {
                    shellyIDs,
                    limit: ENTITY_READ_PAGE_LIMIT,
                    ...(cursor ? {cursor} : {})
                });
            if (page.items?.length) upsertEntities(page.items);
            cursor = page.next_cursor ?? null;
        } while (cursor);
    }

    /**
     * Entities of devices that just appeared or changed shape. Before the first
     * full load lands they are part of it, so nothing is read twice.
     */
    function fetchEntitiesOfDevices(
        shellyIDs: readonly string[]
    ): Promise<void> {
        if (bulkLoaded) return ownerReads.request(shellyIDs);
        if (bulkInFlight) return Promise.resolve();
        return fetchEntities();
    }

    function replayWrites(
        target: Record<string, entity_t>,
        writes: Map<string, entity_t | null>
    ): void {
        for (const [id, value] of writes) {
            if (value === null) delete target[id];
            else target[id] = value;
        }
    }

    async function addEntity(id: string, force = false) {
        // Skip if entity already loaded (e.g. by fetchEntities bulk load)
        if (!force && entities.value[id]) return;
        try {
            const entity = await ws.getEntityInfo(id);
            if (entity) {
                entities.value[entity.id] = entity;
                refreshWrites?.set(entity.id, entity);
                triggerRef(entities);
                version.value++;
                entitiesGuard.bump();
            }
        } catch (err) {
            // Background load (WS events / device snapshot) — not user-triggered.
            console.warn(
                `[addEntity] Failed to get entity info for ${id}:`,
                err
            );
        }
    }

    function removeEntities(oldEntities: string[]) {
        for (const id of oldEntities) {
            delete entities.value[id];
            refreshWrites?.set(id, null);
            eventListeners.delete(id);
        }
        triggerRef(entities);
        version.value++;
        entitiesGuard.bump();
    }

    function upsertEntities(nextEntities: entity_t[]) {
        for (const entity of nextEntities) {
            entities.value[entity.id] = entity;
            refreshWrites?.set(entity.id, entity);
        }
        triggerRef(entities);
        version.value++;
        entitiesGuard.bump();
    }

    async function updateEntity(entityID: string) {
        return await addEntity(entityID, true);
    }

    async function invokeAction(
        entityID: string,
        action: string,
        params?: Record<string, unknown>
    ) {
        const entity = entities.value[entityID];
        if (entity === undefined) {
            return Promise.reject(new Error('Entity not found'));
        }
        if (action === 'toggle') {
            return Promise.reject(
                new Error('Entity controls must send an explicit desired state')
            );
        }

        const devicesStore = useDevicesStore();
        const command: EntityCommand = {action, params};
        const handle = paintOptimistic(
            devicesStore,
            entity,
            command.action,
            command.params
        );
        const intentKey = entityCommandLatestIntentKey(
            entity.type,
            action,
            params
        );
        const laneKey = intentKey ? `${entity.id}:${intentKey}` : null;
        if (laneKey) {
            return enqueueLatestCommand(laneKey, {
                entityID,
                ...command,
                handle
            });
        }

        try {
            return await ws.sendRPC('FLEET_MANAGER', 'Entity.InvokeAction', {
                id: entityID,
                action: command.action,
                params: command.params
            });
        } catch (err) {
            if (handle && shouldIgnoreOptimisticFailure(handle)) return;
            handle?.revert();
            throw err;
        }
    }

    function enqueueLatestCommand(
        laneKey: string,
        command: PreparedCommand
    ): Promise<unknown> {
        return new Promise((resolve, reject) => {
            const request: QueuedCommand = {
                ...command,
                fingerprint: JSON.stringify([command.action, command.params]),
                resolve,
                reject
            };
            const lane = commandLanes.get(laneKey);
            if (lane) {
                lane.queued?.resolve(undefined);
                lane.queued = request;
                return;
            }

            const nextLane: CommandLane = {current: request};
            commandLanes.set(laneKey, nextLane);
            void drainCommandLane(laneKey, nextLane);
        });
    }

    async function drainCommandLane(
        laneKey: string,
        lane: CommandLane
    ): Promise<void> {
        while (lane.current) {
            const current = lane.current;
            const result = await executeQueuedCommand(current);
            const next = lane.queued;
            lane.queued = undefined;

            if (result.success && next?.fingerprint === current.fingerprint) {
                next.resolve(result.value);
                lane.current = undefined;
            } else {
                lane.current = next;
            }
        }
        commandLanes.delete(laneKey);
    }

    async function executeQueuedCommand(
        command: QueuedCommand
    ): Promise<{success: boolean; value?: unknown}> {
        try {
            const value = await ws.sendRPC(
                'FLEET_MANAGER',
                'Entity.InvokeAction',
                {
                    id: command.entityID,
                    action: command.action,
                    params: command.params
                }
            );
            command.resolve(value);
            return {success: true, value};
        } catch (error) {
            if (
                command.handle &&
                shouldIgnoreOptimisticFailure(command.handle)
            ) {
                command.resolve(undefined);
            } else {
                command.handle?.revert();
                command.reject(error);
            }
            return {success: false};
        }
    }

    // Tolerates missing real status — mergeOverlay handles undefined, so the
    // first interaction with a freshly-mounted device still paints optimism.
    function paintOptimistic(
        devicesStore: ReturnType<typeof useDevicesStore>,
        entity: entity_t,
        action: string,
        params: Record<string, unknown> | undefined
    ) {
        const statusObj = devicesStore.devices[entity.source]?.status;
        const statusKey = actionStatusKey(entity, action, params, statusObj);
        if (statusKey === null) return null;
        const currentStatus =
            devicesStore.statusOf(entity.source, statusKey) ?? {};

        const patch = predictedStatusPatchFor(
            entity.type,
            action,
            params,
            currentStatus
        );
        if (!patch) return null;
        return devicesStore.applyOptimistic(entity.source, statusKey, patch);
    }

    function shouldIgnoreOptimisticFailure(handle: {
        isConfirmed(): boolean;
        isSuperseded(): boolean;
    }): boolean {
        return handle.isConfirmed() || handle.isSuperseded();
    }

    function actionStatusKey(
        entity: entity_t,
        action: string,
        params: Record<string, unknown> | undefined,
        statusObj: Record<string, unknown> | undefined
    ): string | null {
        if (entity.type === 'service' && action === 'setVariable') {
            return typeof params?.key === 'string' ? params.key : null;
        }

        const internalId = (entity as {properties?: {id?: number | string}})
            .properties?.id;
        const candidates =
            internalId !== undefined
                ? [`${entity.type}:${internalId}`, entity.type]
                : [entity.type, `${entity.type}:0`];
        // Fall back to canonical key when status hasn't loaded — blocks
        // null-return that would skip the first interaction's overlay.
        return (
            candidates.find((k) => statusObj?.[k] !== undefined) ??
            candidates[0]
        );
    }

    function addListener(entityId: string, callback: (event: string) => void) {
        if (!eventListeners.has(entityId)) {
            eventListeners.set(entityId, []);
        }

        eventListeners.get(entityId)?.push(callback);

        return () => removeListener(entityId, callback);
    }

    function removeListener(
        entityId: string,
        callback: (event: string) => void
    ) {
        const listeners = eventListeners.get(entityId);

        if (!listeners) {
            return;
        }

        const index = listeners.indexOf(callback);
        if (index !== -1) {
            listeners.splice(index, 1);
        }
        if (listeners.length === 0) {
            eventListeners.delete(entityId);
        }
    }

    function notifyEvent(
        entityId: string,
        event: 'single_push' | 'double_push' | 'long_push'
    ) {
        const listeners = eventListeners.get(entityId);

        if (!listeners) {
            return;
        }

        for (const listener of listeners) {
            listener(event);
        }
    }

    // Pre-indexed entity types by device shellyID — O(1) lookup per device
    const typesBySource = computed(() => {
        // Force dependency on version so this recomputes when entities change
        version.value;
        const map = new Map<string, Set<string>>();
        for (const e of Object.values(entities.value)) {
            let types = map.get(e.source);
            if (!types) {
                types = new Set();
                map.set(e.source, types);
            }
            types.add(e.type);
        }
        return map;
    });

    return {
        entities,
        version,
        typesBySource,
        fetchEntities,
        fetchEntitiesOfDevices,
        invokeAction,
        addEntity,
        upsertEntities,
        removeEntities,
        updateEntity,
        notifyEvent,
        addListener
    } as const;
});
