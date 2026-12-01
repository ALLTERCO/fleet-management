import type {
    UploadTicketKind,
    UploadTicketUser
} from '../services/uploadTickets';

type UploadSessionStatus =
    | 'open'
    | 'finalizing'
    | 'finalized'
    | 'cancelled'
    | 'outcome_unknown';

export interface UploadSessionOwner extends UploadTicketUser {
    credentialId?: string;
}

export interface UploadSession {
    id: string;
    kind: UploadTicketKind;
    owner: UploadSessionOwner;
    fileName: string;
    sizeBytes: number;
    offsetBytes: number;
    expectedSha256?: string;
    contentType?: string;
    target?: Record<string, unknown>;
    options?: Record<string, unknown>;
    result?: Record<string, unknown>;
    status: UploadSessionStatus;
    createdAt: number;
    updatedAt: number;
    expiresAt: number;
}
