// Upload ticket shapes other modules see when issuing or answering a one-time ticket

export type UploadTicketKind =
    | 'backup_import'
    | 'firmware'
    | 'background'
    | 'profile_picture'
    | 'report_image'
    | 'email_asset'
    | 'floor_plan'
    | 'virtual_image'
    | 'visual_asset';

// Resource kind owning the uploaded image; scopes upload, permission check, storage path
export type VisualAssetResourceKind =
    | 'virtual-device'
    | 'group'
    | 'bluetooth-device';

export interface UploadTicketPayload {
    locationId?: number;
    username?: string;
    shellyId?: string;
    componentKey?: string;
    resourceKind?: VisualAssetResourceKind;
    resourceId?: string;
}

export interface UploadTicketUser {
    organizationId?: string;
    userId?: string;
    username?: string;
}

export interface UploadTicket {
    kind: UploadTicketKind;
    expiresAt: number;
    organizationId?: string;
    userId?: string;
    username?: string;
    payload: UploadTicketPayload;
}

export interface IssuedUploadTicket extends UploadTicket {
    token: string;
}
