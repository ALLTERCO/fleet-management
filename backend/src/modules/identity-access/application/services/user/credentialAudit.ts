import {
    type AuthzAuditEntry,
    type CredentialAuditInput,
    credentialAuditEntry,
    readyAuthzAuditWriter
} from '../../utils/authz/audit';

interface CredentialAuditDeps {
    writeCredentialEvent(input: CredentialAuditInput): Promise<void>;
}

const defaultDeps: CredentialAuditDeps = {
    writeCredentialEvent: (input) =>
        readyAuthzAuditWriter().writeCredentialEvent(input)
};

export {type AuthzAuditEntry, credentialAuditEntry};

export async function writeCredentialAudit(
    input: CredentialAuditInput,
    deps: CredentialAuditDeps = defaultDeps
): Promise<void> {
    await deps.writeCredentialEvent(input);
}
