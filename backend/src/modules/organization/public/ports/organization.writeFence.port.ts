// Not a Nest token: app wiring fills the slot before boot.

/** What organization's job dispatch asks organization-lifecycle: may the organization still be written. */
export abstract class OrganizationWriteFence {
    /** Resolves when the organization is writable; rejects when it is not. */
    public abstract assertOrganizationWritable(
        organizationId: string
    ): Promise<void>;
}
