// The slot behind identity-access's access events port; app wiring fills it before boot.
import type {AccessEvents} from '../../../public/ports/identityAccess.accessEvents.port';

// One slot, filled by app wiring before boot.
const slot: {events?: AccessEvents} = {};

export function setAccessEvents(events: AccessEvents | undefined): void {
    slot.events = events;
}

/** Sends the user created event; nothing while unset. */
export function emitUserCreated(userId: string, orgId: string): void {
    slot.events?.emitUserCreated(userId, orgId);
}

/** Sends the user updated event; nothing while unset. */
export function emitUserUpdated(userId: string, orgId: string): void {
    slot.events?.emitUserUpdated(userId, orgId);
}

/** Sends the user deleted event; nothing while unset. */
export function emitUserDeleted(userId: string, orgId: string): void {
    slot.events?.emitUserDeleted(userId, orgId);
}

/** Sends the user group created event; nothing while unset. */
export function emitUserGroupCreated(
    id: string,
    name: string,
    orgId: string
): void {
    slot.events?.emitUserGroupCreated(id, name, orgId);
}

/** Sends the user group updated event; nothing while unset. */
export function emitUserGroupUpdated(
    id: string,
    name: string,
    orgId: string
): void {
    slot.events?.emitUserGroupUpdated(id, name, orgId);
}

/** Sends the user group deleted event; nothing while unset. */
export function emitUserGroupDeleted(id: string, orgId: string): void {
    slot.events?.emitUserGroupDeleted(id, orgId);
}

/** Sends the user group members added event; nothing while unset. */
export function emitUserGroupMembersAdded(
    id: string,
    userIds: string[],
    orgId: string
): void {
    slot.events?.emitUserGroupMembersAdded(id, userIds, orgId);
}

/** Sends the user group members removed event; nothing while unset. */
export function emitUserGroupMembersRemoved(
    id: string,
    userIds: string[],
    orgId: string
): void {
    slot.events?.emitUserGroupMembersRemoved(id, userIds, orgId);
}

/** Sends the persona created event; nothing while unset. */
export function emitPersonaCreated(
    id: string,
    name: string,
    orgId: string
): void {
    slot.events?.emitPersonaCreated(id, name, orgId);
}

/** Sends the persona updated event; nothing while unset. */
export function emitPersonaUpdated(
    id: string,
    name: string,
    orgId: string
): void {
    slot.events?.emitPersonaUpdated(id, name, orgId);
}

/** Sends the persona deleted event; nothing while unset. */
export function emitPersonaDeleted(id: string, orgId: string): void {
    slot.events?.emitPersonaDeleted(id, orgId);
}
