// Typed so the HTTP layer can name a wrong-organisation token instead of
// answering with a denial the UI cannot tell apart from any other.
export class AuthContextRejectedError extends Error {
    readonly reason: 'org_mismatch';

    constructor(reason: 'org_mismatch', message: string) {
        super(message);
        this.name = 'AuthContextRejectedError';
        this.reason = reason;
    }
}
