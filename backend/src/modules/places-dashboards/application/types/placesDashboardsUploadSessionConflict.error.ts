import {PlacesDashboardsUploadSessionError} from './placesDashboardsUploadSession.error';

export class PlacesDashboardsUploadSessionConflictError extends PlacesDashboardsUploadSessionError {
    constructor(message: string) {
        super('upload_session_conflict', message);
    }
}
