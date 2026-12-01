// Own email asset shapes spoken by the email-assets port; no other module's file needed

/** A stored email asset without its bytes. */
export interface EmailAssetMetadata {
    id: number;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    createdAt: string;
}

/** A stored email asset; `deduped` when the same bytes were already stored. */
export interface EmailAssetInsertResult extends EmailAssetMetadata {
    deduped: boolean;
}

/** What an email asset insert stores. */
export interface EmailAssetInsertParams {
    organizationId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    bytes: Buffer;
}

/** An email asset's bytes with the name and type to serve them under. */
export interface EmailAssetBytes {
    filename: string;
    contentType: string;
    bytes: Buffer;
}

/** One page of an organization's email assets and their total count. */
export interface EmailAssetList {
    items: EmailAssetMetadata[];
    total: number;
}
