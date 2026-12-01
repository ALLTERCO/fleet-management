import type {listAccessRevoked} from '@platform/database/PostgresProvider';

export interface AccessRecheckDeps {
    now(): number;
    heldOrganizations(): Set<string>;
    listRevoked: typeof listAccessRevoked;
    holdsDevice(externalId: string): boolean;
    // access is null for a deleted device.
    enforce(externalId: string, access: number | null): void;
}
