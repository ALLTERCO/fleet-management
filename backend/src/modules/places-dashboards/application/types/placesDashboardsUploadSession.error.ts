export class PlacesDashboardsUploadSessionError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'UploadSessionError';
        this.code = code;
    }
}
