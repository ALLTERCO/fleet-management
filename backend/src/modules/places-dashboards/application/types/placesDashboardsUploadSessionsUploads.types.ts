import type {UploadTicketKind} from '../services/uploadTickets';
import type {UploadSessionOwner} from './placesDashboardsUploadSessions.types';

export interface BeginUploadSessionInput {
    /** Pre-chosen so the upload quota can count the session before it exists. */
    id?: string;
    kind: UploadTicketKind;
    owner: UploadSessionOwner;
    fileName: string;
    sizeBytes: number;
    expectedSha256?: string;
    contentType?: string;
    target?: Record<string, unknown>;
    options?: Record<string, unknown>;
}

export interface AppendUploadChunkInput {
    sessionId: string;
    owner: UploadSessionOwner;
    offsetBytes: number;
    chunkBytes: number;
}

export interface FinalizeUploadSessionInput {
    sessionId: string;
    owner: UploadSessionOwner;
    sha256: string;
}
