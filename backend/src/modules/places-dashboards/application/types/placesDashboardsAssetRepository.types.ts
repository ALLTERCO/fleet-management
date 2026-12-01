export interface VisualAssetRow {
    id: string;
    organization_id: string;
    file_path: string;
    sha256: string;
    content_type: string;
    size_bytes: number;
    label: string | null;
    uploaded_by: string | null;
    context: string;
    created: string;
}

export interface VisualAssetDto {
    id: string;
    url: string;
    sha256: string;
    contentType: string;
    sizeBytes: number;
    label: string | null;
    uploadedBy: string | null;
    context: string;
    created: string;
}

export interface AssetReferenceCount {
    virtualMetadata: number;
    virtualDevice: number;
    bluDevice: number;
    groups: number;
    physicalDevice: number;
}
