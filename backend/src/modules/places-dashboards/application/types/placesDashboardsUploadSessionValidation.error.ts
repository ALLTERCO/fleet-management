import {PlacesDashboardsUploadSessionError} from './placesDashboardsUploadSession.error';

export class PlacesDashboardsUploadSessionValidationError extends PlacesDashboardsUploadSessionError {
    constructor(message: string) {
        super('upload_session_invalid', message);
    }
}
