// What the socket needs from each store. websocketStores.ts returns the real
// stores and main.ts hands them to the socket; tsc checks there that they fit
// these shapes, so the socket never imports a store that imports it back.

import type {Pinia} from 'pinia';
import type {entity_t, presence, ShellyDeviceExternal} from '@/types';

/** One Alert.* WS event: the id and the fields the server sends with it. */
export interface AlertInstanceEvent {
    method: string;
    alertId: number;
    state?: unknown;
    severity?: unknown;
}

export interface DevicesPort {
    beginBatch(): void;
    endBatch(): void;
    deviceConnected(shelly: ShellyDeviceExternal): void;
    deviceDeleted(shellyID: string): void;
    deviceDisconnected(shellyID: string): void;
    fetchDevices(): unknown;
    patchInfo(shellyID: string, info: any): void;
    patchPresence(shellyID: string, presence: presence): void;
    patchSettings(shellyID: string, settings: any): void;
    patchStatus(shellyID: string, status: any, partial?: boolean): void;
    refreshDevicesInBackground(source: string): void;
}

export interface EntitiesPort {
    addEntity(id: string): unknown;
    fetchEntities(): unknown;
    notifyEvent(
        entityId: string,
        event: 'single_push' | 'double_push' | 'long_push'
    ): void;
    removeEntities(ids: string[]): void;
    updateEntity(entityID: string): unknown;
    upsertEntities(entities: entity_t[]): void;
}

export interface LogPort {
    addLog(
        coloredPart: string,
        message: string,
        color: string,
        category?: string
    ): void;
}

export interface AuthPort {
    readonly loggedIn: boolean;
    fetchUserPermissions(options?: {rerunIfBusy?: boolean}): unknown;
    signOut(reason: string): unknown;
}

export interface AlertsPort {
    fetchRule(id: number): unknown;
    fetchRules(): unknown;
    reconcileHistoryTotal(): unknown;
    resyncOpenInstances(): unknown;
    syncInstancesFromEvents(events: readonly AlertInstanceEvent[]): unknown;
}

export interface GroupsPort {
    applyMembersEvent(event: {
        method: string;
        params: Record<string, unknown>;
    }): void;
    fetchGroup(id: number): unknown;
    fetchGroups(): unknown;
}

export interface ChannelsPort {
    fetchChannel(id: number): Promise<{name?: string} | null>;
    fetchChannels(): unknown;
}

export interface DestinationsPort {
    fetchDestination(id: number): unknown;
    fetchDestinations(): unknown;
    fetchMembers(id: number): unknown;
}

export interface DirectoryPort {
    fetch(id: string): unknown;
    fetchAll(): unknown;
}

type StoreSet<T> = {pinia: Pinia | undefined} & Partial<T>;

export type ConnectStores = StoreSet<{
    devicesStore: DevicesPort;
    entitiesStore: EntitiesPort;
    logStore: LogPort;
}>;

export type ResyncStores = StoreSet<{
    authStore: AuthPort;
    devicesStore: DevicesPort;
    jobsStore: {restoreActive(): unknown};
    alertsStore: AlertsPort;
    notificationsStore: {resyncAfterReconnect(): unknown};
}>;

export type OnConnectStores = StoreSet<{
    entityStore: EntitiesPort;
    devicesStore: DevicesPort;
    groupsStore: GroupsPort;
    locationsStore: {fetchLocations(): unknown};
    tagsStore: {fetchTag(id: number): unknown; fetchTags(): unknown};
}>;

// Stores the WS dispatcher's org-scoped CRUD liveness branches refetch.
export type LivenessStores = StoreSet<{
    groupsStore: GroupsPort;
    tagsStore: {fetchTag(id: number): unknown; fetchTags(): unknown};
    channelsStore: ChannelsPort;
    toastStore: {warning(message: string): unknown};
    alertsStore: AlertsPort;
    certificatesStore: {fetchAll(): unknown};
    credentialsStore: unknown;
    destinationsStore: DestinationsPort;
    organizationStore: {refetchProfile(): unknown};
    personasStore: DirectoryPort;
    userGroupsStore: DirectoryPort & {fetchMembers(id: string): unknown};
    usersStore: {fetchUsers(): unknown};
}>;

export interface WebsocketStores {
    getConnectStores(): ConnectStores;
    getResyncStores(): ResyncStores;
    getOnConnectStores(): OnConnectStores;
    getLivenessStores(): LivenessStores;
}
