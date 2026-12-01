export class DbCheckoutTimeoutError extends Error {
    readonly code = 'DB_POOL_CHECKOUT_TIMEOUT';

    constructor() {
        // pg-pool's text, so isTransientDatabaseError keeps the data queued.
        super('timeout exceeded when trying to connect');
        this.name = 'DbCheckoutTimeoutError';
    }
}
