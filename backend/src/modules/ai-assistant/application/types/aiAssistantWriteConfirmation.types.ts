export interface VerifiedWrite extends WriteAction {
    /** Token issue time and expiry in ms, for single-use claiming. */
    issuedAtMs: number;
    expiresAtMs: number;
}

export interface WriteAction {
    method: string;
    params: Record<string, unknown>;
    username: string;
    organizationId: string | null;
    credentialId?: string;
    idempotencyKey?: string;
}
