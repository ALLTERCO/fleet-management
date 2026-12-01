import type {Caller} from '@platform/rpc/Caller';

/** A remembered approval belongs to a person in an organization; a caller without both has none to see. */
export function personOf(
    sender: Caller
): {organizationId: string; userId: string} | undefined {
    const organizationId = sender.getOrganizationId();
    const userId = sender.getUserId();
    return organizationId && userId ? {organizationId, userId} : undefined;
}
