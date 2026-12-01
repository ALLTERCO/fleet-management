export class SocketNotOpenError extends Error {
    constructor() {
        super('socket not open');
        this.name = 'SocketNotOpenError';
    }
}
