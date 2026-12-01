// The live events identity-access sends when its users, user groups and personas
// change. The app fills it at start (src/app/wiring/identityAccess.wiring.ts).

/** User, user group and persona change events for the organization's live clients. */
export abstract class AccessEvents {
    /** A user was created in the organization. */
    public abstract emitUserCreated(userId: string, orgId: string): void;
    /** A user of the organization changed. */
    public abstract emitUserUpdated(userId: string, orgId: string): void;
    /** A user was removed from the organization. */
    public abstract emitUserDeleted(userId: string, orgId: string): void;
    /** A user group was created in the organization. */
    public abstract emitUserGroupCreated(
        id: string,
        name: string,
        orgId: string
    ): void;
    /** A user group of the organization changed. */
    public abstract emitUserGroupUpdated(
        id: string,
        name: string,
        orgId: string
    ): void;
    /** A user group was removed from the organization. */
    public abstract emitUserGroupDeleted(id: string, orgId: string): void;
    /** Users were added to a user group. */
    public abstract emitUserGroupMembersAdded(
        id: string,
        userIds: string[],
        orgId: string
    ): void;
    /** Users were removed from a user group. */
    public abstract emitUserGroupMembersRemoved(
        id: string,
        userIds: string[],
        orgId: string
    ): void;
    /** A persona was created in the organization. */
    public abstract emitPersonaCreated(
        id: string,
        name: string,
        orgId: string
    ): void;
    /** A persona of the organization changed. */
    public abstract emitPersonaUpdated(
        id: string,
        name: string,
        orgId: string
    ): void;
    /** A persona was removed from the organization. */
    public abstract emitPersonaDeleted(id: string, orgId: string): void;
}
