import {PlacesDashboardsUploadSessionError} from './placesDashboardsUploadSession.error';

export class PlacesDashboardsUploadSessionNotFoundError extends PlacesDashboardsUploadSessionError {
    constructor() {
        super('upload_session_not_found', 'Upload session not found');
    }
}
