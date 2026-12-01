export class DatabasePrivilegeError extends Error {
    constructor(readonly code: string) {
        super(code);
        this.name = 'DatabasePrivilegeError';
    }
}
