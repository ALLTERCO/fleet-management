// Typed error of the organization module; the api layer turns it into RpcError.

/** The organization-lifecycle requests are not wired yet, so the operation cannot run. */
export class OrganizationLifecycleUnwiredError extends Error {
    public constructor(public readonly operation: string) {
        super(`${operation} failed`);
        this.name = 'OrganizationLifecycleUnwiredError';
    }
}
