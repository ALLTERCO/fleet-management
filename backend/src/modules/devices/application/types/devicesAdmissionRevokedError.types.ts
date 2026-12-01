// Registration refused: the device row was not ALLOWED when it registered.
export class AdmissionRevokedError extends Error {
    readonly code = 'admission_revoked';
    constructor(readonly shellyID: string) {
        super(`device ${shellyID} is no longer allowed`);
        this.name = 'AdmissionRevokedError';
    }
}
