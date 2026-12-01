import * as EventDistributor from '../../modules/devices/application/services/EventDistributor';

import type {AccessEvents} from '../../modules/identity-access/public/ports/identityAccess.accessEvents.port';

/** identity-access's access events port over devices' event distributor. */
export class IdentityAccessAccessEventsAdapter implements AccessEvents {
    public emitUserCreated(userId: string, orgId: string): void {
        EventDistributor.emitUserCreated(userId, orgId);
    }

    public emitUserUpdated(userId: string, orgId: string): void {
        EventDistributor.emitUserUpdated(userId, orgId);
    }

    public emitUserDeleted(userId: string, orgId: string): void {
        EventDistributor.emitUserDeleted(userId, orgId);
    }

    public emitUserGroupCreated(id: string, name: string, orgId: string): void {
        EventDistributor.emitUserGroupCreated(id, name, orgId);
    }

    public emitUserGroupUpdated(id: string, name: string, orgId: string): void {
        EventDistributor.emitUserGroupUpdated(id, name, orgId);
    }

    public emitUserGroupDeleted(id: string, orgId: string): void {
        EventDistributor.emitUserGroupDeleted(id, orgId);
    }

    public emitUserGroupMembersAdded(
        id: string,
        userIds: string[],
        orgId: string
    ): void {
        EventDistributor.emitUserGroupMembersAdded(id, userIds, orgId);
    }

    public emitUserGroupMembersRemoved(
        id: string,
        userIds: string[],
        orgId: string
    ): void {
        EventDistributor.emitUserGroupMembersRemoved(id, userIds, orgId);
    }

    public emitPersonaCreated(id: string, name: string, orgId: string): void {
        EventDistributor.emitPersonaCreated(id, name, orgId);
    }

    public emitPersonaUpdated(id: string, name: string, orgId: string): void {
        EventDistributor.emitPersonaUpdated(id, name, orgId);
    }

    public emitPersonaDeleted(id: string, orgId: string): void {
        EventDistributor.emitPersonaDeleted(id, orgId);
    }
}
